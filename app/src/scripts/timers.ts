// Script timers (state/timers.json), drawn the same way on the Status page and under the inbox list.
import { esc, when, toast, postJson } from './ui';
import { FAILED, WAIT, STOPPED, WORKING } from './status-icons';

export type TimersData = { timers: any[]; external: any[] };

const ok = (x: any) => x.exit === 0;
/** 30 -> "30 min", 120 -> "2 h", 1440 -> "day", 90 stays "90 min". */
const every = (m: number) => (m === 1440 ? 'day' : m % 1440 === 0 ? `${m / 1440} days` : m === 60 ? 'hour' : m % 60 === 0 ? `${m / 60} h` : `${m} min`);
const failed = (t: any) => !!t.last?.end && !ok(t.last);
/** On, not running, and more than two intervals (plus a little) since its last start: the clock has stopped for it. */
const stale = (t: any) => t.on && !t.running && !!t.last && Date.now() - new Date(t.last.start).getTime() > (t.everyMinutes * 2 + 5) * 60_000;

export async function fetchTimers(): Promise<TimersData | null> {
  const r = await fetch('/api/timers');
  return r.ok ? r.json() : null;
}

/** One line for a folded strip: "2 on · all ok", and whether anything needs a look. */
export function timersSummary(d: TimersData): { text: string; bad: boolean } {
  const on = d.timers.filter((t) => t.on), bad = on.filter((t) => failed(t) || stale(t));
  const off = d.timers.length - on.length;
  const text = !d.timers.length ? 'none' : `${on.length} on${off ? `, ${off} off` : ''} · ${bad.length ? bad.map((t) => `${t.name} ${failed(t) ? 'failed' : 'has not run'}`).join(', ') : 'all ok'}`;
  return { text, bad: bad.length > 0 };
}

export function timerRowsHtml(d: TimersData, dueWord: (iso: string) => string = when): string {
  const rows = d.timers.map((t: any) => {
    const l = t.last;
    const lastTxt = !l ? 'Not run yet' : !l.end ? `Started ${when(l.start)}` : `Ran ${when(l.start)} · ${ok(l) ? 'ok' : `exit ${l.exit ?? '?'}`}${l.line ? ' · ' + esc(l.line) : ''}`;
    const fails = (t.runs as any[]).filter((x) => x.end && !ok(x)).length;
    return `<div class="row-static">
      <span class="row-icon ${failed(t) ? 'text-red-500 dark:text-red-400' : ''}">${t.running ? WORKING : failed(t) ? FAILED : WAIT}</span>
      <span class="min-w-0 flex-1"><span class="flex items-baseline gap-2"><span class="min-w-0 flex-1 truncate">${esc(t.name)} <span class="text-xs text-stone-500">every ${every(t.everyMinutes)}</span></span>
        <span class="shrink-0 text-xs tabular-nums text-stone-500">${t.running ? 'running' : !t.on ? 'off' : t.next ? dueWord(t.next) : ''}</span>
        <button class="quiet-btn font-normal" type="button" data-timer-run="${esc(t.name)}" ${t.running ? 'disabled' : ''} title="Run this script now">Run</button>
        <input type="checkbox" class="switch self-center" data-timer-toggle="${esc(t.name)}" ${t.on ? 'checked' : ''} aria-label="${esc(t.name)} on"></span>
        <span class="row-meta truncate" title="${esc(t.command)}">${lastTxt}${t.runs.length ? ` · ${t.runs.length} ${t.runs.length === 1 ? 'run' : 'runs'} logged${fails ? `, ${fails} failed` : ''}` : ''}</span></span>
    </div>`;
  });
  for (const e of d.external) rows.push(`<div class="row-static">
      <span class="row-icon">${STOPPED}</span>
      <span class="min-w-0 flex-1"><span class="flex items-baseline gap-2"><span class="min-w-0 flex-1 truncate">${esc(e.name)} <span class="text-xs text-stone-500">Task Scheduler, read-only</span></span><span class="shrink-0 text-xs text-stone-500">${esc(e.status)}</span></span>
        <span class="row-meta truncate">${e.lastRun ? `Last ${esc(e.lastRun)} · result ${esc(e.lastResult ?? '?')}` : ''}${e.nextRun ? ` · next ${esc(e.nextRun)}` : ''}</span></span>
    </div>`);
  return rows.join('') || '<p class="px-4 text-xs text-stone-500">No timers. Add one to <code>state/timers.json</code>.</p>';
}

/** The Run button and the on/off switch inside `el`. */
export function wireTimers(el: HTMLElement, reload: () => void) {
  el.addEventListener('click', async (e) => {
    const name = ((e.target as HTMLElement).closest('[data-timer-run]') as HTMLElement | null)?.dataset.timerRun;
    if (name && (await postJson('/api/timers', { name, action: 'run' }))) { toast(`Started ${name}`); setTimeout(reload, 1500); }
  });
  el.addEventListener('change', async (e) => {
    const t = e.target as HTMLInputElement, name = t.dataset.timerToggle;
    if (name) { await postJson('/api/timers', { name, action: t.checked ? 'on' : 'off' }); reload(); }
  });
}
