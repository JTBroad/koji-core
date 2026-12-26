// The calendar (projects/koji-app/plans/10-one-list.md, step 5): opens from Upcoming and shows when each task comes back, runs
// or is due. Look-only: a tap opens the task. Computers get the month with titles in it, phones a small month and a list of days.
// chat.astro owns the page; this file owns #cal. What lands on which day is in lib/calendar.ts.
import { $, esc, AGENT } from './ui';
import { REPEAT_WORD } from './when';
import { svg, REPEAT, titleHtml, projName } from './one-list';
import { clock, dayKey, daysTo, type TaskRow } from '../lib/one-list';
import { calAt, daysOf, monthDays, type CalEvent } from '../lib/calendar';

interface Page { tasks: () => TaskRow[]; back: () => void }

const CHIP = {
  due: 'bg-red-500/15 text-red-800 hover:bg-red-500/25 dark:text-red-200',
  user: 'bg-amber-500/15 text-amber-900 hover:bg-amber-500/25 dark:text-amber-200',
  koji: 'bg-sky-500/15 text-sky-900 hover:bg-sky-500/25 dark:text-sky-200',
};
const DOT = { due: 'bg-red-500', user: 'bg-amber-500', koji: 'bg-sky-500' };
const KINDS = ['due', 'user', 'koji'] as const;
const DAY_ROWS = 5; // in the whole-month list, so one full day can't bury the rest

const word = (e: CalEvent) => (e.kind === 'due' ? 'Due' : e.often ? (e.t.repeat === 'min' ? 'Every minute' : 'Hourly') : clock(new Date(e.at)));
const dayText = (d: Date, now: number) => {
  const n = daysTo(d.getTime(), now), s = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  return n === 0 ? `Today, ${s}` : n === 1 ? `Tomorrow, ${s}` : s;
};

export function mountCalendar(page: Page) {
  let on = false, month = calAt('', Date.now()).month, day: string | null = null;
  let html = '', scroll = 0, ready = false;

  function draw() {
    if (!on) return;
    ready = true;
    const now = Date.now(), today = dayKey(now), cells = monthDays(month.getFullYear(), month.getMonth());
    if (day && day < today) day = null; // midnight passed
    const end = new Date(cells.at(-1)!); end.setDate(end.getDate() + 1);
    const days = daysOf(page.tasks(), cells[0].getTime(), end.getTime(), now);
    const inMonth = (d: Date) => d.getMonth() === month.getMonth();

    const row = (e: CalEvent) => `<a href="?task=${e.t.slug}" data-task="${e.t.slug}" class="flex min-h-11 items-center gap-2.5 rounded-lg px-4 py-1.5 hover:bg-stone-100 md:min-h-9 md:px-2 dark:hover:bg-stone-900"><i class="size-2 shrink-0 rounded-full ${DOT[e.kind]}" aria-hidden="true"></i><span class="min-w-0 flex-1"><span class="block text-sm leading-snug text-pretty">${titleHtml(e.t.title)}</span>${e.t.project ? `<span class="block text-xs text-stone-500">${esc(projName(e.t.project))}</span>` : ''}</span>${e.t.repeat && e.kind !== 'due' ? `<span class="text-stone-400" title="Repeats ${esc(REPEAT_WORD[e.t.repeat] ?? e.t.repeat)}">${svg(REPEAT, 'size-3')}</span>` : ''}<span class="shrink-0 text-xs tabular-nums ${e.kind === 'due' ? 'font-medium text-red-700 dark:text-red-300' : 'text-stone-500'}">${word(e)}</span></a>`;
    const block = (d: Date, all: boolean) => {
      const k = dayKey(d.getTime()), ev = days.get(k) ?? [], some = all || ev.length <= DAY_ROWS + 1 ? ev : ev.slice(0, DAY_ROWS);
      return `<section class="py-1.5"><h2 class="px-4 py-1 text-xs font-medium text-stone-500 md:px-2">${esc(dayText(d, now))}</h2>${some.map(row).join('') || '<p class="px-4 py-2 text-sm text-stone-500 md:px-2">Nothing on this day.</p>'}${some.length < ev.length ? `<button type="button" data-cal-day="${k}" class="min-h-11 w-full rounded-lg px-4 text-left text-xs text-stone-500 hover:bg-stone-100 md:min-h-9 md:px-2 dark:hover:bg-stone-900">${ev.length - some.length} more</button>` : ''}</section>`;
    };
    const picked = day ? cells.find((d) => dayKey(d.getTime()) === day) : undefined;

    const cell = (d: Date) => {
      const k = dayKey(d.getTime()), ev = days.get(k) ?? [], sel = k === day, past = k < today, fit = ev.length > 3 ? 2 : 3;
      const num = sel ? 'bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900' : k === today ? 'font-semibold text-amber-700 ring-1 ring-inset ring-amber-500 dark:text-amber-400' : `${past || !inMonth(d) ? 'text-stone-400 dark:text-stone-600' : ''} ${past ? '' : 'hover:bg-stone-200 dark:hover:bg-stone-800'}`;
      const said = `${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}${k === today ? ', today' : ''}, ${ev.length || 'nothing'} scheduled`;
      return `<div class="min-w-0 max-md:flex max-md:justify-center md:min-h-26 md:border-b md:border-r md:border-stone-200 md:p-1 md:dark:border-stone-800">
          <button type="button" data-cal-day="${k}" aria-pressed="${sel}" aria-label="${said}" ${past ? 'disabled' : ''} class="flex size-11 flex-col items-center justify-center rounded-xl text-sm tabular-nums md:size-7 md:rounded-lg md:text-xs ${num}">${d.getDate()}<span class="mt-0.5 flex h-1.5 gap-0.5 md:hidden">${KINDS.filter((x) => ev.some((e) => e.kind === x)).map((x) => `<i class="size-1.5 rounded-full ${DOT[x]} ${inMonth(d) ? '' : 'opacity-50'}"></i>`).join('')}</span></button>
          <div class="mt-0.5 space-y-0.5 max-md:hidden ${inMonth(d) ? '' : 'opacity-60'}">${ev.slice(0, fit).map((e) => `<a href="?task=${e.t.slug}" data-task="${e.t.slug}" title="${esc(`${word(e)}: ${e.t.title}`)}" class="${ev.length < 3 ? 'line-clamp-2 break-words leading-tight' : 'block truncate'} rounded-md px-1.5 py-0.5 text-xs ${CHIP[e.kind]}"><b class="font-semibold">${word(e)}</b> ${esc(e.t.title)}</a>`).join('')}${ev.length > fit ? `<button type="button" data-cal-day="${k}" tabindex="-1" class="block w-full rounded-md px-1.5 py-0.5 text-left text-xs text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-900">${ev.length - fit} more</button>` : ''}</div>
        </div>`;
    };
    const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
    // On a computer a picked day opens under its own week, so it's never below the screen
    const grid = weeks.map((w) => w.map(cell).join('') + (picked && w.includes(picked) ? `<div class="col-span-7 border-b border-r border-stone-200 bg-stone-100/50 px-1 max-md:hidden dark:border-stone-800 dark:bg-stone-900/40">${block(picked, true)}</div>` : '')).join('');
    const listed = cells.filter((d) => inMonth(d) && days.has(dayKey(d.getTime())));
    const next = `<div class="-mx-4 md:hidden">${picked ? `${block(picked, true)}<button type="button" data-cal-day="${day}" class="min-h-11 px-4 text-sm text-stone-500 underline">Show the whole month</button>` : listed.map((d) => block(d, false)).join('')}</div>`;
    const key = (k: keyof typeof DOT, text: string) => `<span class="flex items-center gap-1.5"><i class="size-2 rounded-full ${DOT[k]}"></i>${text}</span>`;
    const out = `<div class="grid grid-cols-7 pb-1 text-center text-xs text-stone-500" aria-hidden="true">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="grid grid-cols-7 md:border-l md:border-t md:border-stone-200 md:dark:border-stone-800">${grid}</div>
      ${listed.length || picked ? '' : '<p class="py-4 text-center text-sm text-stone-500">Nothing scheduled this month.</p>'}
      <p class="flex flex-wrap gap-x-4 gap-y-1 py-2.5 text-xs text-stone-500 max-md:justify-center">${key('user', 'Comes back to you')}${key('koji', `${esc(AGENT)} runs it`)}${key('due', 'Deadline')}</p>${next}`;
    $('cal-title').textContent = month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const here = dayKey(month.getTime()).slice(0, 7) === today.slice(0, 7);
    ($('cal-prev') as HTMLButtonElement).disabled = here; // nothing is kept for days that passed
    $('cal-today').classList.toggle('hidden', here);
    if (out === html) return;
    const had = $('cal-body').contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : null;
    $('cal-body').innerHTML = html = out;
    // The same button after the redraw, so the keyboard stays where it was
    const again = had?.calDay ? `[data-cal-day="${had.calDay}"]` : had?.task ? `[data-task="${had.task}"]` : '';
    if (again) ([...$('cal-body').querySelectorAll(again)].find((x) => (x as HTMLElement).offsetParent) as HTMLElement | undefined)?.focus({ preventScroll: true });
  }

  const url = () => history.replaceState(null, '', `?cal=${day ?? dayKey(month.getTime()).slice(0, 7)}`);
  const go = (m: Date, d: string | null) => { month = m; day = d; url(); draw(); };
  const turn = (by: number) => { if (by > 0 || !($('cal-prev') as HTMLButtonElement).disabled) go(new Date(month.getFullYear(), month.getMonth() + by, 1), null); };

  $('cal-back').onclick = page.back;
  $('cal-prev').onclick = () => turn(-1);
  $('cal-next').onclick = () => turn(1);
  $('cal-today').onclick = () => go(calAt('', Date.now()).month, null);
  $('cal-body').addEventListener('click', (e) => {
    const k = ((e.target as HTMLElement).closest('[data-cal-day]') as HTMLElement | null)?.dataset.calDay;
    if (!k) return;
    if (k === day) return go(month, null);
    const at = calAt(k, Date.now());
    go(at.month, at.day);
  });
  document.addEventListener('keydown', (e) => {
    if (!on || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.defaultPrevented || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'Escape') { if (day) go(month, null); else page.back(); }
    else if (e.key === 'ArrowRight') turn(1);
    else if (e.key === 'ArrowLeft') turn(-1);
    else return;
    e.preventDefault();
  });

  return {
    draw,
    on: () => on,
    /** `keep`: the month, day and place on the page it was left at. `at`: a month or a day from a link; empty = this month. */
    start(at: string, keep = false) {
      on = true;
      if (!keep) { ({ month, day } = calAt(at, Date.now())); scroll = 0; }
      url();
    },
    /** Once the section is visible. */
    show() { draw(); window.scrollTo(0, scroll); },
    leave() { if (on && ready) scroll = window.scrollY; on = false; },
  };
}
