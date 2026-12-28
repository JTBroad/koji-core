import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from './paths';
import type { HarnessId } from './harnesses';
import { FAMILIES, currentModels, canonicalModel, type Family } from './models';

// state/control.json: the user's switches. Starts paused so nothing spends money until the user says so.

export type CycleJob = 'dream' | 'improve';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

const FAMILY_EFFORT: Record<Family, Effort | null> = {
  haiku: 'high', // never below high on Haiku
  sonnet: 'high',
  opus: 'medium',
  fable: 'low',
};

/** Default effort per model (brain/router.md), keyed by the current model IDs (lib/models.ts). null = the model has no effort setting. */
export function modelEffort(): Record<string, Effort | null> {
  const cur = currentModels();
  return {
    ...Object.fromEntries(FAMILIES.map((f) => [cur[f], FAMILY_EFFORT[f]])),
    default: 'medium', // Codex: the model its own config picks
    // OpenCode's models (ids like local/x): no effort setting is passed, so none is offered
    ...Object.fromEntries(readJson<{ models?: string[] }>(path.join(STATE_DIR, 'opencode-models.json'), {}).models?.map((m) => [m, null]) ?? []),
  };
}

/** The effort to actually send: none for models without effort support. */
export function effortFor(model: string, effort: Effort | null | undefined): Effort | null {
  const def = modelEffort()[canonicalModel(model)];
  if (def === null) return null;
  return effort ?? def ?? 'medium';
}

export interface CycleSettings {
  harness: HarnessId;
  model: string;
  effort: Effort | null; // every model run uses an explicit effort level (null only where unsupported)
  everyHours: number; // due when the last run/commit is older than this
  maxUsd: number | null; // hard cap per run (Claude Code --max-budget-usd); null = no cap
  maxMinutes: number | null; // time limit per run, for every harness; null = no limit
}

export interface ScanSettings {
  harness: HarnessId;
  model: string;
  effort: Effort | null;
  everyMinutes: number; // how often the app checks the inbox files (free); a model runs only if something changed
  maxUsd: number | null;
  maxMinutes: number | null;
}

export interface HeartbeatSettings {
  enabled: boolean;
  harness: HarnessId; // runs both the gate and the beat
  model: string; // the real beat
  effort: Effort | null;
  gateModel: string; // the quick "is there work to move forward?" check
  gateEffort: Effort | null;
  minHours: number; // Koji picks the next beat within [minHours, maxHours]
  maxHours: number;
  quietStart: string; // HH:MM, user's time zone: no nudges in this window (Koji may still work)
  quietEnd: string;
  timeZone: string;
  maxUsd: number | null;
  maxMinutes: number | null;
}

export interface Control {
  paused: boolean;
  monthlyCapUsd: number | null; // null = no monthly cap (subscription plans)
  archiveWarnMB: number; // past this, the app files an inbox item with options for the chat archive
  maxChats: number; // chats that may reply at the same time (cycles still run alone)
  chatMaxMinutes?: number; // runaway guard: longest one chat reply may run. Default 720 (12 h)
  chatQuietMinutes?: number; // a chat reply with no output for this long is stopped as stuck. Default 120
  keepAwake?: boolean; // hold off sleep while a job runs (lib/awake.ts). Default true
  openUrlsInChat?: boolean; // set BROWSER for chat runs so links open as chat notes (app/open-url.mjs). Default true
  lateAnswers?: boolean; // a background job that ends after its reply can add a follow-up to the chat (lib/engine.ts). Default true
  alongside?: boolean; // Run alongside button + trigger words: queued messages can run side by side with the current reply. Default true
  usageCeilingPct?: number; // background work waits past this share of a plan window (5 h); the week stays on pace. Default 90
  usageBoost?: { pct: number; until: string; skipWeek?: boolean }; // a one-off 5 h line until `until` (ISO); skipWeek also ignores the week pace until then
  voice?: string; // the voice Koji speaks with (lib/tts.ts). Default: the first installed one
  nameHeard?: { name: string; as: string[] }; // how the mic mishears the agent's name, taught in Setup. Kept with the name: a rename drops them
  voiceSpeed?: number; // how fast it talks, one of SPEEDS (lib/stretch.ts). Default DEFAULT_SPEED
  harnesses: Record<HarnessId, boolean>; // which harnesses show up as options (chat and every job)
  dream: CycleSettings;
  improve: CycleSettings;
  scan: ScanSettings;
  heartbeat: HeartbeatSettings;
}

const FILE = path.join(STATE_DIR, 'control.json');

export const DEFAULTS: Control = {
  paused: true,
  monthlyCapUsd: null,
  archiveWarnMB: 100,
  maxChats: 3,
  harnesses: { claude: true, copilot: false, pi: false, codex: false, agy: false, grok: false, opencode: false },
  // Cadence, models and effort match the main Koji's tuned settings; the per-run caps stay so a new copy can't overspend.
  dream: { harness: 'claude', model: 'claude-sonnet-5-5', effort: 'high', everyHours: 24, maxUsd: 0.5, maxMinutes: 20 },
  improve: { harness: 'claude', model: 'claude-opus-5-5', effort: 'medium', everyHours: 12, maxUsd: 1, maxMinutes: 30 },
  scan: { harness: 'claude', model: 'claude-haiku-5-5', effort: 'xhigh', everyMinutes: 30, maxUsd: 0.5, maxMinutes: 15 },
  heartbeat: {
    enabled: true, harness: 'claude', model: 'claude-sonnet-5-5', effort: 'high', gateModel: 'claude-haiku-5-5', gateEffort: 'xhigh',
    minHours: 0.15, maxHours: 0.5, quietStart: '23:00', quietEnd: '07:00',
    // Until onboarding (or Status settings) saves one, guess this machine's zone. Never a hardcoded place.
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', maxUsd: 0.5, maxMinutes: 20,
  },
};

/** True for an IANA zone name this runtime knows ("Europe/Berlin", "UTC"). */
export const validZone = (z: unknown): z is string => {
  if (typeof z !== 'string' || !z.trim()) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; }
};

export function getControl(): Control {
  const saved = readJson<Partial<Control>>(FILE, {});
  const c = {
    ...DEFAULTS,
    ...saved,
    harnesses: { ...DEFAULTS.harnesses, ...saved.harnesses },
    dream: { ...DEFAULTS.dream, ...saved.dream },
    improve: { ...DEFAULTS.improve, ...saved.improve },
    scan: { ...DEFAULTS.scan, ...saved.scan },
    heartbeat: { ...DEFAULTS.heartbeat, ...saved.heartbeat },
  };
  // Saved models read as their family's current version (a family bump needs no settings edit).
  for (const j of [c.dream, c.improve, c.scan, c.heartbeat]) j.model = canonicalModel(j.model);
  c.heartbeat.gateModel = canonicalModel(c.heartbeat.gateModel);
  return c;
}

export function setControl(patch: Partial<Control>): Control {
  const next = { ...getControl(), ...patch };
  writeJson(FILE, next);
  return next;
}
