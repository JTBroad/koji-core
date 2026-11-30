import type { APIRoute } from 'astro';
import { readTimers, lastRun, nextRun, isRunning, setTimerOn, runTimer, readLog, externalStatus } from '../../lib/timers';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

// Script timers (state/timers.json): list with status, turn on/off, run now.
export const GET: APIRoute = async () => {
  const f = readTimers();
  const log = readLog();
  return json({
    timers: f.timers.map((t) => ({ ...t, running: isRunning(t.name), last: lastRun(t.name) ?? null, next: nextRun(t)?.toISOString() ?? null, runs: log[t.name] ?? [] })),
    external: (f.external ?? []).map((e) => ({ ...e, ...externalStatus(e) })),
  });
};

export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  const t = readTimers().timers.find((x) => x.name === body.name);
  if (!t) return json({ error: 'no such timer' }, 404);
  if (body.action === 'on' || body.action === 'off') return json({ ok: setTimerOn(t.name, body.action === 'on') });
  if (body.action === 'run') return json({ ok: runTimer(t), skipped: isRunning(t.name) });
  return json({ error: 'unknown action' }, 400);
};
