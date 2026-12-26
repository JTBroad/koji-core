import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, ensureDir } from './paths';

// state/runs.jsonl: one line per finished run. The status page and the clock both read this.

export type Job = 'dream' | 'improve' | 'scan' | 'gate' | 'beat' | 'chat' | 'check' | 'ask'; // ask: a subagent via app/ask.mjs

export interface Run {
  id: string;
  job: Job;
  trigger: 'clock' | 'manual' | 'queue';
  harness: string;
  model: string;
  effort?: string | null;
  started: string;
  ended?: string;
  result?: 'success' | 'error' | 'stopped' | 'timeout' | 'limited'; // limited: stopped on a usage limit (see limitResetAt)
  costUsd?: number | null;
  commit?: string | null;
  limitResetAt?: string | null; // result 'limited': when the limit lifts (ISO), if the harness said
  summary?: string;
  items?: string[]; // inbox scan: the item slugs it was given
  logFile?: string;
  task?: string; // a chat turn in a task's thread: the item's slug
  left?: string; // such a turn that left its task as it was: the file's hash then. While it still matches, there's nothing new to work on
}

const FILE = path.join(STATE_DIR, 'runs.jsonl');

export function readRuns(): Run[] {
  try {
    return fs
      .readFileSync(FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Run);
  } catch {
    return [];
  }
}

export function appendRun(run: Run) {
  ensureDir(STATE_DIR);
  fs.appendFileSync(FILE, JSON.stringify(run) + '\n');
}

/** End time of the job's last run. `successOnly` ignores failed/stopped/timed-out runs. */
export function lastRunEnded(job: Job, successOnly = false): Date | null {
  const runs = readRuns().filter((r) => r.job === job && r.ended && (!successOnly || r.result === 'success'));
  return runs.length ? new Date(runs[runs.length - 1].ended!) : null;
}

export function monthSpendUsd(now = new Date()): number {
  const month = now.toISOString().slice(0, 7);
  return readRuns()
    .filter((r) => r.started.startsWith(month))
    .reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
}

/** Harnesses whose latest finished run stopped on a usage limit that hasn't reset yet. */
export function limitedHarnesses(now = Date.now()): Set<string> {
  const last = new Map<string, Run>();
  for (const r of readRuns()) if (r.ended) last.set(r.harness, r);
  return new Set([...last].filter(([, r]) => r.result === 'limited' && (!r.limitResetAt || new Date(r.limitResetAt).getTime() > now)).map(([h]) => h));
}
