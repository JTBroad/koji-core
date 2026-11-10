import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'cross-spawn';
import { STATE_DIR, readJson, writeJson } from './paths';
import type { HarnessId } from './harnesses';

// Subscription usage per harness, in state/usage.json. Each source is free to read:
// - Claude Code: every run's stream reports a rate_limit_event (session + weekly windows). Saved as runs happen.
// - Copilot CLI: GitHub's copilot_internal/user endpoint (the one Copilot's own footer uses), via `gh api`. Monthly.
// - Codex: its session files (~/.codex/sessions) log rate limits after each turn. Untested until Codex is installed.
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

let refreshing = false;
/** Re-read the sources that can be read without running a model, if stale (or forced). Never throws. */
export async function refreshUsage(ids: HarnessId[], force = false) {
  if (refreshing) return;
  refreshing = true;
  try {
    const u = loadUsage();
    const stale = (id: HarnessId) => ids.includes(id) && (force || !u[id] || Date.now() - new Date(u[id]!.at).getTime() > STALE_MS);
    if (stale('copilot')) { const c = await copilotUsage(); if (c) saveUsage('copilot', c); }
    if (stale('codex')) { const c = codexUsage(); if (c) saveUsage('codex', c); }
  } catch { /* usage is best-effort */ } finally { refreshing = false; }
}
