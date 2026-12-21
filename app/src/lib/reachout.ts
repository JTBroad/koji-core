// Reach-out rules: how many Koji-started pushes a day, and whether they wait out quiet hours. Source: brain/reach-out.md.
// Missing file = the defaults below, so copies without it behave the same.
import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR, readJson, writeJson } from './paths';
import { frontmatter } from './frontmatter';

export const KOJI_SOURCES = ['heartbeat', 'dream-cycle', 'improve', 'improvement-cycle', 'inbox-scan'];
const COUNT = path.join(STATE_DIR, 'reach-out.json');

export function reachOutRules(): { maxPerDay: number | null; holdInQuiet: boolean } {
  let fm: Record<string, string> = {};
  try { fm = frontmatter(fs.readFileSync(path.join(KOJI_HOME, 'brain', 'reach-out.md'), 'utf8')).fm; } catch { /* defaults */ }
  const raw = (fm.max_pushes_per_day ?? '3').replace(/#.*/, '').trim();
  const n = Number(raw);
  const quiet = (fm.hold_in_quiet_hours ?? 'yes').replace(/#.*/, '').trim();
  return {
    maxPerDay: raw === 'none' || !Number.isFinite(n) ? null : Math.max(0, n),
    holdInQuiet: !/^(no|false|off)\b/i.test(quiet),
  };
}

/** Today's date in the user's time zone, YYYY-MM-DD. Falls back to UTC if `tz` is invalid. */
const today = (tz: string) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
};

export function sentToday(tz: string): number {
  const c = readJson<{ day: string; count: number }>(COUNT, { day: '', count: 0 });
  return c.day === today(tz) ? c.count : 0;
}

export function countOne(tz: string) {
  writeJson(COUNT, { day: today(tz), count: sentToday(tz) + 1 });
}
