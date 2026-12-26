import path from 'node:path';
import { engine } from './engine';
import { STATE_DIR, readJson } from './paths';
import { getControl, modelEffort } from './control';
import { harnessList, unusable, HARNESS_IDS, type HarnessId } from './harnesses';
import { loadUsage, readingNow, refreshUsage } from './usage';
import { readRuns, monthSpendUsd, lastRunEnded } from './runs';
import { listInbox } from './inbox';
import { needsYou } from './task-rows';
import { queuedTasks } from './task-threads';
import { loadScanState } from './scan';
import { buildReceipt } from './receipt';
import { loadHeartbeat, isQuiet, scorecard } from './heartbeat';
import { awakeState } from './awake';

/** Everything the Status page shows, in one JSON snapshot. */
export function statusSnapshot() {
  const control = getControl();
  void refreshUsage(HARNESS_IDS.filter((id) => control.harnesses[id])); // background, at most every 15 min; the page looks again while it runs
  const cycle = (job: 'dream' | 'improve') => ({
    ...control[job],
    lastDone: engine.lastDone(job)?.toISOString() ?? null,
    harnessProblem: unusable(control[job].harness, control.harnesses),
    dueAt: engine.dueAt(job).toISOString(),
  });
  const open = listInbox().filter((i) => i.status === 'open');
  return {
    now: new Date().toISOString(),
    paused: control.paused,
    receipt: buildReceipt(),
    harnesses: harnessList(control.harnesses),
    usage: loadUsage(),
    usageReading: readingNow(),
    modelEffort: modelEffort(),
    current: engine.current ? { run: engine.current.run, log: engine.current.log.slice(-100) } : null,
    awake: awakeState(), // keep-awake while working: held, releasing, or off
    running: engine.active.size, // chats can run side by side; "current" is the one the Now card shows
    leftovers: engine.leftoverJobs,
    cycles: { dream: cycle('dream'), improve: cycle('improve') },
    scan: {
      ...control.scan,
      lastCheck: loadScanState().lastCheck,
      lastRun: lastRunEnded('scan')?.toISOString() ?? null,
      dueAt: engine.scanDueAt().toISOString(),
      harnessProblem: unusable(control.scan.harness, control.harnesses),
      pending: engine.scanPending(),
    },
    heartbeat: { ...control.heartbeat, ...loadHeartbeat(), harnessProblem: unusable(control.heartbeat.harness as HarnessId, control.harnesses), quietNow: isQuiet(control.heartbeat), scorecard: scorecard() },
    // Quiet gate checks ("BEAT_OK") and subagent asks aren't interesting history; failed ones are. Asks still count in spend.
    recent: readRuns().filter((r) => (r.job !== 'gate' && r.job !== 'ask') || r.result !== 'success').slice(-10).reverse(),
    spend: { usedUsd: monthSpendUsd(), capUsd: control.monthlyCapUsd },
    // Written by the supervisor (app/start.mjs): last rebuild result and when the server started.
    app: readJson<{ state?: string; since?: string; commit?: string; build?: { ok: boolean; at: string; message: string } | null }>(path.join(STATE_DIR, 'app.json'), {}),
    draining: engine.draining,
    inbox: {
      forUser: needsYou(engine.tasksWorking, queuedTasks()),
      forKoji: open.filter((i) => i.for === 'koji'),
    },
  };
}
