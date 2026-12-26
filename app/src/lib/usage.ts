import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'cross-spawn';
import { STATE_DIR, readJson, writeJson } from './paths';
import { ADAPTERS, type HarnessId } from './harnesses'; // they import each other: only use ADAPTERS inside functions

// Subscription usage per harness, in state/usage.json. Each source is free to read:
// - Claude Code: every run's stream reports a rate_limit_event (session + weekly windows). Saved as runs happen.
// - Copilot CLI: GitHub's copilot_internal/user endpoint (the one Copilot's own footer uses), via `gh api`. Monthly.
// - Codex: its session files (~/.codex/sessions) log rate limits after each turn. Untested until Codex is installed.
// - Antigravity: `agy usage --json`. One weekly window per model group.
// - Grok: `grok usage` can't show the plan yet (1.0.100), so ask its agent mode (`grok agent stdio`) for `_x.ai/billing`,
//   the numbers its own /usage screen shows. No session starts and no model runs. Undocumented, so it may move.
// - pi: runs on an API key, so there's no subscription to track.

export interface UsageWindow {
  label: string; // "Session (5 h)", "Week", "Month"
  usedPct: number; // 0–100
  resetsAt: string | null; // ISO
}

export interface Usage {
  at: string; // when this reading was taken
  source: string; // where it came from, shown in the UI
  windows: UsageWindow[];
  note?: string;
}

const FILE = path.join(STATE_DIR, 'usage.json');
const STALE_MS = 15 * 60_000;
const READ_TIMEOUT_MS = 30_000;

export const loadUsage = () => readJson<Partial<Record<HarnessId, Usage>>>(FILE, {});

export function saveUsage(id: HarnessId, u: Usage) {
  writeJson(FILE, { ...loadUsage(), [id]: u });
}

/** When a harness's most-used window resets (ISO), from the last reading. Null if we have none. For a limit stop with no reset time of its own. */
export function limitResetFor(id: HarnessId): string | null {
  const w = (loadUsage()[id]?.windows ?? []).filter((x) => x.resetsAt && new Date(x.resetsAt).getTime() > Date.now());
  w.sort((a, b) => b.usedPct - a.usedPct);
  return w[0]?.resetsAt ?? null;
}

/** Why background work on a harness should wait for its plan window, or null. It leaves room for the user's own use:
 *  a short window (5 h, month) stops at `ceiling`%, and the week stays on pace (ceiling × the share of the week gone,
 *  plus 10 points), so a busy day can't eat the whole week. A window that has reset since the reading doesn't count. */
export function overBudget(id: HarnessId, ceiling = 90, weekCeiling = ceiling): string | null {
  const now = Date.now();
  for (const w of loadUsage()[id]?.windows ?? []) {
    const reset = w.resetsAt ? new Date(w.resetsAt).getTime() : 0;
    if (reset <= now) continue;
    const when = new Date(reset).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' });
    if (/^Week/.test(w.label)) {
      if (!Number.isFinite(weekCeiling)) continue; // a boost that skips the week
      const gone = Math.min(1, Math.max(0, 1 - (reset - now) / (7 * 86400_000)));
      const pace = Math.min(weekCeiling, Math.round(weekCeiling * gone + 10));
      if (w.usedPct >= pace) return `${w.label} is at ${w.usedPct}%, ahead of its pace (${pace}% by now; resets ${when})`;
    } else if (w.usedPct >= ceiling) return `${w.label} is at ${w.usedPct}%, past the ${ceiling}% line (resets ${when})`;
  }
  return null;
}

const pct = (n: unknown) => Math.max(0, Math.min(100, Math.round(Number(n) * 10) / 10));
const iso = (epochSec: unknown) => (typeof epochSec === 'number' && epochSec > 0 ? new Date(epochSec * 1000).toISOString() : null);

const CLAUDE_WINDOWS: Record<string, string> = {
  five_hour: 'Session (5 h)', seven_day: 'Week', seven_day_opus: 'Week (Opus)', seven_day_sonnet: 'Week (Sonnet)',
};

/** Claude Code's `rate_limit_event.rate_limit_info` → Usage. */
export function claudeUsage(info: any): Usage | null {
  const w = info?.unifiedWindows;
  if (!w || typeof w !== 'object') return null;
  const windows = Object.entries(w).map(([k, v]: [string, any]) => ({
    label: CLAUDE_WINDOWS[k] ?? k.replace(/_/g, ' '), usedPct: pct((v?.utilization ?? 0) * 100), resetsAt: iso(v?.resetsAt),
  }));
  const note = info.isUsingOverage ? 'Using extra usage (overage).' : info.status && info.status !== 'allowed' ? `Status: ${info.status}` : undefined;
  return { at: new Date().toISOString(), source: 'Claude Code run', windows, note };
}

/** Copilot: monthly premium-request budget. Needs `gh` logged in to the same GitHub account as Copilot. */
function copilotUsage(): Promise<Usage | null> {
  return new Promise((resolve) => {
    let out = '';
    const c = spawn('gh', ['api', 'copilot_internal/user'], { windowsHide: true });
    c.stdout!.on('data', (d) => (out += d));
    c.on('error', () => resolve(null));
    c.on('close', () => {
      try {
        const d = JSON.parse(out);
        const p = d.quota_snapshots?.premium_interactions;
        if (!p) return resolve(null);
        const resetsAt = d.quota_reset_date_utc ?? (d.quota_reset_date ? new Date(d.quota_reset_date + 'T00:00:00Z').toISOString() : null);
        resolve({
          at: new Date().toISOString(), source: `gh api (${d.copilot_plan ?? 'copilot'} plan)`,
          windows: p.unlimited ? [] : [{ label: 'Month', usedPct: pct(100 - Number(p.percent_remaining ?? 100)), resetsAt }],
          note: p.unlimited ? 'Unlimited premium requests.' : p.overage_count ? `${p.overage_count} over budget this month.` : undefined,
        });
      } catch { resolve(null); }
    });
  });
}

/** Codex: the newest session file's last rate-limit snapshot. Format from Codex's rollout files; unverified here. */
function codexUsage(): Usage | null {
  const root = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'sessions');
  const newest = (dir: string): string | null => {
    if (!fs.existsSync(dir)) return null;
    const names = fs.readdirSync(dir).sort().reverse();
    for (const n of names) {
      const p = path.join(dir, n);
      if (fs.statSync(p).isDirectory()) { const f = newest(p); if (f) return f; }
      else if (n.endsWith('.jsonl')) return p;
    }
    return null;
  };
  const file = newest(root);
  if (!file) return null;
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').reverse();
  for (const l of lines) {
    let d: any; try { d = JSON.parse(l); } catch { continue; }
    const rl = d.payload?.rate_limits ?? d.rate_limits;
    if (!rl) continue;
    const at = d.timestamp ? new Date(d.timestamp).getTime() : fs.statSync(file).mtimeMs;
    const win = (w: any) => w && {
      label: w.window_minutes >= 10_000 ? 'Week' : w.window_minutes ? `Session (${Math.round(w.window_minutes / 60)} h)` : 'Window',
      usedPct: pct(w.used_percent),
      resetsAt: w.resets_at ? iso(w.resets_at) : w.resets_in_seconds != null ? new Date(at + w.resets_in_seconds * 1000).toISOString() : null,
    };
    return { at: new Date(at).toISOString(), source: 'Codex session files', windows: [win(rl.primary), win(rl.secondary)].filter(Boolean) as UsageWindow[] };
  }
  return null;
}

/** `agy usage --json` → Usage. The label names the model group only when there's more than one. */
export function agyParse(d: any): Usage | null {
  const groups = d?.command?.data?.groups;
  if (d?.status !== 'SUCCESS' || !Array.isArray(groups)) return null;
  const windows = groups.flatMap((g: any) => (g.buckets ?? []).filter((b: any) => typeof b.remaining_fraction === 'number').map((b: any) => {
    const kind = b.window === 'weekly' ? 'Week' : /^5|five/i.test(b.window ?? '') ? 'Session (5 h)' : String(b.window || b.name || 'Window');
    const group = String(g.name ?? '').replace(/ models$/i, '');
    return { label: groups.length > 1 && group ? `${kind} (${group})` : kind, usedPct: pct((1 - b.remaining_fraction) * 100), resetsAt: b.reset_time ?? null };
  }));
  return windows.length ? { at: new Date().toISOString(), source: 'agy usage', windows } : null;
}

function agyUsage(): Promise<Usage | null> {
  return new Promise((resolve) => {
    let out = '';
    const c = spawn(ADAPTERS.agy.cmd, ['usage', '--json'], { windowsHide: true, cwd: os.tmpdir(), stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => c.kill(), READ_TIMEOUT_MS);
    c.stdout!.on('data', (d) => (out += d));
    c.on('error', () => { clearTimeout(timer); resolve(null); });
    c.on('close', () => { clearTimeout(timer); try { resolve(agyParse(JSON.parse(out))); } catch { resolve(null); } });
  });
}

/** Grok's `_x.ai/billing` result → Usage. It leaves creditUsagePercent out while the window is unused. */
export function grokParse(r: any): Usage | null {
  const c = r?.config, p = c?.currentPeriod;
  if (!p?.end) return null;
  const type = String(p.type ?? '');
  const end = new Date(p.end);
  return {
    at: new Date().toISOString(), source: `Grok CLI (${r.subscription_tier ?? 'Grok'} plan)`,
    windows: [{ label: /WEEK/.test(type) ? 'Week' : /MONTH/.test(type) ? 'Month' : 'Period', usedPct: pct(c.creditUsagePercent ?? 0), resetsAt: isNaN(end.getTime()) ? null : end.toISOString() }],
  };
}

function grokUsage(): Promise<Usage | null> {
  return new Promise((resolve) => {
    // In the temp folder, so it doesn't load this repo's rules or MCP servers.
    const c = spawn(ADAPTERS.grok.cmd, ['agent', '--no-leader', 'stdio'], { windowsHide: true, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'ignore'] });
    const timer = setTimeout(() => { c.kill(); resolve(null); }, READ_TIMEOUT_MS);
    const send = (o: object) => c.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
    const finish = (u: Usage | null) => { resolve(u); c.stdin!.end(); }; // it exits by itself once stdin closes; the timer is the backstop
    let buf = '';
    c.stdin!.on('error', () => {}); // it quit early: 'close' settles it
    c.on('error', () => { clearTimeout(timer); resolve(null); });
    c.on('close', () => { clearTimeout(timer); resolve(null); });
    c.stdout!.on('data', (d) => {
      buf += d;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let m: any; try { m = JSON.parse(buf.slice(0, i)); } catch { continue; }
        if (m.id === 1 && !m.method) m.error ? finish(null) : send({ id: 2, method: '_x.ai/billing', params: {} });
        else if (m.id === 2 && !m.method) finish(grokParse(m.result));
      }
    });
    send({ id: 1, method: 'initialize', params: { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'koji', version: '2' } } });
  });
}

const READERS: Partial<Record<HarnessId, () => Usage | null | Promise<Usage | null>>> = { copilot: copilotUsage, codex: codexUsage, agy: agyUsage, grok: grokUsage };
const reading = new Set<HarnessId>();
/** The harnesses being read right now, so Status can say so and look again. */
export const readingNow = (): HarnessId[] => [...reading];
const lastTry = new Map<HarnessId, number>(); // a source that can't be read (logged out, say) isn't tried again on every page refresh
/** Re-read the sources that can be read without running a model, if stale (or forced). Side by side, so a slow one doesn't hold the rest. Never throws. */
export async function refreshUsage(ids: HarnessId[], force = false) {
  const u = loadUsage();
  await Promise.all(ids.map(async (id) => {
    const read = READERS[id];
    const last = Math.max(lastTry.get(id) ?? 0, u[id] ? new Date(u[id]!.at).getTime() : 0);
    if (!read || reading.has(id) || (!force && Date.now() - last <= STALE_MS)) return;
    reading.add(id);
    lastTry.set(id, Date.now());
    try { const r = await read(); if (r) saveUsage(id, r); } catch { /* usage is best-effort */ } finally { reading.delete(id); }
  }));
}
