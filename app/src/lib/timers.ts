import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { spawn } from 'cross-spawn';
import { KOJI_HOME, STATE_DIR, readJson, writeJson } from './paths';

// Script timers: "run this command every N minutes", with no model call.
// The list is state/timers.json (per machine, not in git). Runs are logged to state/timers-log.json.
// App-only: harnesses don't run timers, they just edit the file. Works on Windows, macOS, and Linux
// (commands run through the system shell from KOJI_HOME).

export type Timer = { name: string; command: string; everyMinutes: number; on: boolean };
/** A job another scheduler runs (e.g. Windows Task Scheduler). Shown read-only so its state is visible here. */
export type External = { name: string; schtask: string };
type TimersFile = { timers: Timer[]; external?: External[] };
export type TimerRun = { start: string; end?: string; exit?: number | null; line?: string };

const FILE = path.join(STATE_DIR, 'timers.json');
const LOG = path.join(STATE_DIR, 'timers-log.json');
const KEEP = 60; // runs kept per timer (a day of 30-min runs fits)
const MAX_RUN_MS = 10 * 60_000; // a run longer than this is killed
const TICK_MS = 60_000;

const running = new Map<string, number>(); // timer name -> pid (in memory: a restart forgets, which is fine)
let clock: ReturnType<typeof setInterval> | undefined;

export function readTimers(): TimersFile {
  const f = readJson<TimersFile>(FILE, { timers: [] });
  const timers = (Array.isArray(f.timers) ? f.timers : []).filter(
    (t) => t && typeof t.name === 'string' && typeof t.command === 'string' && Number(t.everyMinutes) >= 1,
  );
  return { timers, external: Array.isArray(f.external) ? f.external : [] };
}

export function readLog(): Record<string, TimerRun[]> {
  return readJson<Record<string, TimerRun[]>>(LOG, {});
}

function logRun(name: string, run: TimerRun) {
  const log = readLog();
  const runs = (log[name] ?? []).filter((r) => r.start !== run.start);
  runs.push(run);
  log[name] = runs.slice(-KEEP);
  writeJson(LOG, log);
}

/** Turn a timer on or off. Returns false if there's no timer by that name. */
export function setTimerOn(name: string, on: boolean): boolean {
  const f = readTimers();
  const t = f.timers.find((x) => x.name === name);
  if (!t) return false;
  t.on = on;
  writeJson(FILE, f);
  return true;
}

export const isRunning = (name: string) => running.has(name);

export function lastRun(name: string): TimerRun | undefined {
  const runs = readLog()[name];
  return runs?.[runs.length - 1];
}

/** When it runs next: null if off; `now` if it has never run. */
export function nextRun(t: Timer, now = Date.now()): Date | null {
  if (!t.on) return null;
  const last = lastRun(t.name);
  return new Date(last ? new Date(last.start).getTime() + t.everyMinutes * 60_000 : now);
}

const lastLine = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop()?.slice(0, 300) ?? '';

/** Start one run now (skipped if the last one is still going). */
export function runTimer(t: Timer): boolean {
  if (running.has(t.name)) return false;
  const start = new Date().toISOString();
  let out = '';
  const p = spawn(t.command, { cwd: KOJI_HOME, shell: true, windowsHide: true, env: { ...process.env, KOJI_HOME, KOJI_TIMER: t.name } });
  if (!p.pid) {
    logRun(t.name, { start, end: start, exit: null, line: 'could not start' });
    return false;
  }
  running.set(t.name, p.pid);
  logRun(t.name, { start });
  const keep = (b: Buffer) => { out = (out + b.toString()).slice(-4000); };
  p.stdout?.on('data', keep);
  p.stderr?.on('data', keep);
  const limit = setTimeout(() => { out += '\nkilled: ran over 10 minutes'; p.kill(); }, MAX_RUN_MS);
  const finish = (exit: number | null, err?: Error) => {
    if (!running.has(t.name)) return;
    clearTimeout(limit);
    running.delete(t.name);
    logRun(t.name, { start, end: new Date().toISOString(), exit, line: err ? err.message : lastLine(out) });
  };
  p.on('error', (e) => finish(null, e));
  p.on('close', (code) => finish(code));
  return true;
}

export function tickTimers(now = Date.now()) {
  for (const t of readTimers().timers) {
    const next = nextRun(t, now);
    if (next && next.getTime() <= now) runTimer(t);
  }
}

export function startTimers() {
  if (clock) return;
  clock = setInterval(() => { try { tickTimers(); } catch { /* a bad file must not stop the app */ } }, TICK_MS);
}

export function stopTimers() {
  if (clock) clearInterval(clock);
  clock = undefined;
}

/** Status of a Task Scheduler job (Windows only). Read-only. */
export function externalStatus(e: External): { status: string; lastRun?: string; lastResult?: string; nextRun?: string } {
  if (process.platform !== 'win32') return { status: 'Task Scheduler is Windows-only' };
  try {
    const csv = execFileSync('schtasks', ['/query', '/tn', e.schtask, '/v', '/fo', 'CSV'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    const [head, row] = csv.trim().split(/\r?\n/).map((l) => l.replace(/^"|"$/g, '').split('","'));
    const get = (k: string) => row?.[head.indexOf(k)];
    return { status: get('Status') ?? 'unknown', lastRun: get('Last Run Time'), lastResult: get('Last Result'), nextRun: get('Next Run Time') };
  } catch {
    return { status: 'not found' };
  }
}
