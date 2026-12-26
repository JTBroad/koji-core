// The new chat list ("one list", projects/koji-app/plans/10-one-list.md): tasks from inbox/ sit in the thread list.
// Upcoming on top, then Needs you, then threads. This file draws those groups and runs a task's own actions (Done, Later,
// Schedule, Run now); chat.astro owns the list, the open chat and the composer. The grouping rules are in lib/one-list.ts.
import { $, esc, ago, toast, AGENT } from './ui';
import { whenText, whenPop, applyWhen, REPEAT_WORD } from './when';
import { groupTasks, bucketOf, aheadAt, why, markOf, shortWhen, tomorrow, nextWeek, dayKey, type TaskRow, type UpLine } from '../lib/one-list';
import type { Runner } from './picker';

export type TaskItem = {
  slug: string; title: string; for: 'user' | 'koji'; status: 'open' | 'later' | 'done'; created: string; project: string; repeat: string;
  bodyHtml: string; updatesView: { date: string; who: string; name: string; html: string }[]; runner: Runner | null;
  /** A normal chat that comes back later, or that Koji asked something in (lib/marks.ts). */
  mark?: boolean;
  extra?: Record<string, string>; waitsOn: { slug: string; title: string }[];
};

/** What the page gives this file: where things are, and how to move. */
interface Page {
  tasks: () => TaskRow[];
  /** The open thread's task, or null. */
  item: () => TaskItem | null;
  reload: () => Promise<void>; // the list and the open thread
  /** The open chat, when Later or a reminder can be put on it: a normal one, with something said in it. */
  plain: () => string | null;
  leave: (at: { id?: string; slug?: string }) => void; // back to where the thread was opened from, if it's still on screen
  open: (slug: string) => void;
  chat: () => string | null; // the open chat
  isMain: () => boolean;
  redraw: () => void; // the list only
  setModel: (r: Runner) => void;
}

// ---- On or off, per browser ----

const KEY = 'koji.oneList';
const read = (): { on: boolean; since: string } | null => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return s && { on: s.on === true, since: s.since ?? '' }; } catch { return null; } };
/** On unless this browser switched back to the classic list. */
const had = read();
export const firstVisit = !had;
let state = had ?? { on: true, since: new Date().toISOString() };
if (!had) try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* blocked: on for this visit */ }
export const oneOn = () => state.on;
/** `since` = when this browser first turned it on: a task thread you never opened counts as unread only after that. */
export const oneSince = () => state.since;
export function setOne(on: boolean) {
  state = { on, since: state.since || new Date().toISOString() };
  localStorage.setItem(KEY, JSON.stringify(state));
}

/** whenText in the middle of a sentence: "Back tomorrow 9am". */
const whenIn = (at: string) => whenText(at).replace(/^Tomorrow/, 'tomorrow');

// ---- The groups ----

export const svg = (d: string, cls: string) => `<svg viewBox="0 0 24 24" class="${cls}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const REPEAT = '<path d="M4 11a7 7 0 0 1 12-4.5L19 9M20 13a7 7 0 0 1-12 4.5L5 15M19 4.5V9h-4.5M5 19.5V15h4.5"/>';
const chev = (open: boolean) => svg('<path d="m9 6 6 6-6 6"/>', `size-3.5 shrink-0 text-stone-400 transition-transform ${open ? 'rotate-90' : ''}`);
/** A leading [Word] in a title is its section: shown as a small chip. */
export const titleHtml = (title: string) => { const m = title.match(/^\[(\w+)\]\s*/); return (m ? `<span class="chip mr-1.5 bg-stone-200 capitalize text-stone-600 dark:bg-stone-800 dark:text-stone-300">${esc(m[1])}</span>` : '') + esc(m ? title.slice(m[0].length) : title); };
export const projName = (n: string) => n.charAt(0).toUpperCase() + n.slice(1).replace(/-/g, ' ');

const SHOW_NEEDS = 4, SHOW_NEXT = 2;
let allNeeds = false;
let needsFolded = localStorage.getItem('koji.needsFolded') === '1';

const rowCls = (here: boolean) => `flex items-center gap-2 px-4 pointer-coarse:min-h-11 md:rounded-lg md:px-2 ${here ? 'bg-stone-200 dark:bg-stone-800' : 'hover:bg-stone-100 dark:hover:bg-stone-900'}`;
const moreBtn = (attrs: string, text: string) => `<button type="button" ${attrs} class="w-full px-4 py-1.5 text-left text-xs text-stone-500 hover:bg-stone-100 pointer-coarse:min-h-11 md:rounded-lg md:px-2 dark:hover:bg-stone-900">${text}</button>`;

function upLine(l: UpLine, now: number, here: string | null): string {
  const one = (t: TaskRow, at: string) => `<a href="?task=${t.slug}" data-task="${t.slug}" class="${rowCls(t.slug === here)} py-1.5"><span class="min-w-0 flex-1 truncate text-sm">${titleHtml(t.title)}</span>${t.repeat ? `<span class="text-stone-400" title="Repeats ${esc(REPEAT_WORD[t.repeat] ?? t.repeat)}">${svg(REPEAT, 'size-3')}</span>` : ''}<span class="shrink-0 text-xs text-stone-500 tabular-nums">${at}</span></a>`;
  const at = esc(shortWhen(l.at, now));
  if (l.items.length === 1) return one(l.items[0], at);
  // Several parked for one day: the calendar shows them, on that day
  return `<button type="button" data-cal-open="${dayKey(l.at)}" class="${rowCls(false)} w-full py-1.5 text-left"><span class="min-w-0 flex-1 truncate text-sm">${l.items.length} back from Later</span>${chev(false)}<span class="shrink-0 text-xs text-stone-500 tabular-nums">${at}</span></button>`;
}

/** Upcoming, then Needs you: its header folds the list and starts one at a time. `dot`: the thread's new-reply dot. `here`: the task on screen. `screen`: which of the two screens is open. */
export function groupsHtml(tasks: TaskRow[], here: string | null, screen: 'stack' | 'cal' | null, dot: (slug: string) => string): string {
  const now = Date.now(), g = groupTasks(tasks, now);
  const n = g.needs.length, stack = screen === 'stack', cal = screen === 'cal';
  // A deadline alone is enough for the calendar to have something in it
  const strip = !g.upcoming.length && !tasks.some((t) => t.due && t.status !== 'done') ? '' : `<section class="mb-2 border-y border-stone-200 py-1 md:rounded-xl md:border dark:border-stone-800" aria-label="Upcoming">
      <div class="flex items-center px-4 py-1 text-xs font-medium text-stone-500 md:px-2"><h2 class="flex-1">Upcoming</h2><button type="button" data-cal-open="" aria-pressed="${cal}" class="quiet-act flex items-center gap-0.5 pointer-coarse:min-h-9 ${cal ? 'text-stone-900 dark:text-stone-100' : ''}">Calendar${svg('<path d="m9 6 6 6-6 6"/>', 'size-3.5')}</button></div>
      ${g.upcoming.slice(0, SHOW_NEXT).map((l) => upLine(l, now, here)).join('')}</section>`;
  // Five fit as well as "four, then 1 more" would
  const some = allNeeds || g.needs.length <= SHOW_NEEDS + 1 ? g.needs : g.needs.slice(0, SHOW_NEEDS);
  const need = (t: TaskRow) => {
    const w = why(t, now);
    return `<a href="?task=${t.slug}" data-task="${t.slug}" class="${rowCls(t.slug === here)} py-2 md:py-1.5"><span class="min-w-0 flex-1"><span class="line-clamp-2 text-sm leading-snug text-pretty">${titleHtml(t.title)}</span><span class="mt-0.5 block truncate text-xs text-stone-500"><span class="${w.hot ? 'font-medium text-red-700 dark:text-red-300' : ''}">${esc(w.text)}</span>${t.project ? ` · ${esc(projName(t.project))}` : ''}</span></span>${dot(t.slug)}</a>`;
  };
  const needs = !n ? '' : `<section class="mb-1" aria-label="Needs you">
      <div class="flex items-stretch px-4 text-xs font-medium text-stone-500 md:px-2"><button type="button" data-one-fold aria-expanded="${!needsFolded}" class="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left hover:text-stone-900 pointer-coarse:min-h-11 dark:hover:text-stone-100">${chev(!needsFolded)}<span>Needs you</span><span class="rounded-full bg-amber-500/15 px-1.5 font-semibold tabular-nums text-amber-700 dark:text-amber-400">${n}</span></button><button type="button" id="stack-go" aria-pressed="${stack}" class="flex shrink-0 items-center gap-0.5 pl-2.5 pr-1 font-semibold text-amber-700 underline-offset-2 hover:text-amber-800 pointer-coarse:min-h-11 dark:text-amber-400 dark:hover:text-amber-300 ${stack ? 'underline' : ''}">One at a time${svg('<path d="m9 6 6 6-6 6"/>', 'size-3.5')}</button></div>
      ${needsFolded ? '' : some.map(need).join('') + (g.needs.length > SHOW_NEEDS + 1 ? moreBtn('data-one-needs', allNeeds ? 'Show fewer' : `${g.needs.length - SHOW_NEEDS} more`) : '')}</section>`;
  return strip + needs + (strip || needs ? '<h2 class="px-4 py-1.5 text-xs font-medium text-stone-500 md:px-2">Threads</h2>' : '');
}

/** "Queued", "On hold"... on a task of Koji's. */
export const markHtml = (t: TaskRow) => { const m = markOf(t, AGENT); return `<span class="shrink-0 text-xs font-medium ${m.text === 'Working' || m.text === 'Queued' ? 'text-sky-700 dark:text-sky-300' : 'text-stone-500'}" title="${esc(m.tip)}">${m.text}</span>`; };

/** A task with no chat yet, as a row among the threads or search results: drawn from its file. */
export function taskRowHtml(t: TaskRow, here: boolean, nested = false): string {
  const now = Date.now(), b = bucketOf(t, now), at = aheadAt(t, now);
  const end = b === 'rest' ? markHtml(t) : `<span class="shrink-0 text-xs text-stone-500">${b === 'done' ? 'Done' : b === 'needs' ? 'Your turn' : at ? esc(shortWhen(at, now)) : 'Later'}</span>`;
  return `<a href="?task=${t.slug}" data-task="${t.slug}" ${nested ? '' : 'data-proj-drop=""'} class="flex items-center gap-2 ${nested ? 'rounded-lg px-2 py-2 md:py-1' : 'px-4 py-3 md:rounded-lg md:px-2 md:py-1.5'} ${here ? 'bg-stone-200 dark:bg-stone-800' : 'hover:bg-stone-100 md:text-stone-600 dark:hover:bg-stone-900 md:dark:text-stone-400'}"><span class="min-w-0 flex-1 truncate text-sm">${titleHtml(t.title)}</span>${end}</a>`;
}

// ---- The task card on top of an open thread ----

const cardOpen = new Map<string, boolean>(); // what the user chose, per task
const allUpdates = new Set<string>();
const SHOW_UPDATES = 5;

/** `quiet`: the thread has messages, so the card starts folded. */
export function cardHtml(i: TaskItem, quiet: boolean, codeCopy: (html: string) => string): string {
  const open = cardOpen.get(i.slug) ?? !quiet;
  const x = i.extra ?? {}, now = Date.now();
  const facts = [
    i.status === 'done' ? 'Done' : i.status === 'later' ? `Back ${esc(whenIn(x.until ?? ''))}` : i.for === 'user' ? 'Your turn' : `${esc(AGENT)}’s turn`,
    i.status !== 'later' && x.remind && new Date(x.remind).getTime() > now ? `${i.for === 'koji' ? 'Runs' : 'Reminds you'} ${esc(whenIn(x.remind))}` : '',
    i.repeat ? esc(REPEAT_WORD[i.repeat] ?? i.repeat) : '',
    x.due ? `Due ${esc(new Date(`${x.due.slice(0, 10)}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' }))}` : '',
    i.waitsOn.length ? `Waits on ${i.waitsOn.map((w) => `<a href="?task=${w.slug}" data-task="${w.slug}" class="underline">${esc(w.title)}</a>`).join(', ')}` : '',
  ].filter(Boolean).join(' · ');
  const ups = i.updatesView, hidden = allUpdates.has(i.slug) ? 0 : Math.max(0, ups.length - SHOW_UPDATES);
  const day = (d: string) => (d ? new Date(`${d}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '');
  const history = !ups.length ? '' : `<div class="mt-4 border-t border-stone-200 pt-3 dark:border-stone-800"><h3 class="text-xs font-medium text-stone-500">History</h3>
      ${hidden ? `<button type="button" data-one-updates class="quiet-act mt-1.5 text-xs">Show ${hidden} earlier</button>` : ''}
      <ul class="mt-2 space-y-2.5">${ups.slice(hidden).map((u) => `<li class="text-sm"><span class="text-xs text-stone-500">${esc(u.name || 'Note')} · ${esc(day(u.date))}</span><div class="md">${codeCopy(u.html)}</div></li>`).join('')}</ul></div>`;
  return `<section class="mt-3 rounded-2xl border border-stone-200 dark:border-stone-800" aria-label="The task">
      <button type="button" data-one-card aria-expanded="${open}" class="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm pointer-coarse:min-h-11"><span class="font-medium">Task</span><span class="min-w-0 flex-1 truncate text-xs text-stone-500">${facts.replace(/<a [^>]*>|<\/a>/g, '')}</span>${chev(open)}</button>
      ${open ? `<div class="px-4 pb-4">${i.waitsOn.length ? `<p class="mb-2 text-xs text-stone-500">${facts}</p>` : ''}<h2 class="mb-2 font-semibold leading-snug">${titleHtml(i.title)}</h2>${i.bodyHtml ? `<div class="md">${codeCopy(i.bodyHtml)}</div>` : ''}${history}</div>` : ''}</section>`;
}

/** A task's answers while it's the user's turn, and which one Koji would pick. */
export function choicesOf(i: TaskItem): { label: string; best: boolean }[] {
  const x = i.extra ?? {};
  if (i.status !== 'open' || i.for !== 'user' || (!x.owner && new Date(x.remind ?? '').getTime() > Date.now())) return [];
  return (x.choices ?? '').split('|').map((c) => c.trim()).filter(Boolean).slice(0, 3).map((label) => ({ label, best: label === (x.pick ?? '').trim() }));
}
/** The answer buttons, above the message box so they're in reach however long the task is. */
export function choicesHtml(i: TaskItem, busy: boolean): string {
  const all = busy ? [] : choicesOf(i);
  return all.map(({ label: c, best }) =>
    `<button type="button" data-one-choice="${esc(c)}" class="min-h-11 rounded-xl px-3.5 py-2 text-left text-sm font-medium disabled:opacity-40 ${best ? 'bg-stone-900 text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-stone-300' : 'border border-stone-300 bg-white hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:hover:bg-stone-800'}">${esc(c)}${best && all.length > 1 ? `<span class="ml-2 whitespace-nowrap text-xs font-normal opacity-70">${esc(AGENT)}’s pick</span>` : ''}</button>`).join('');
}

/** Above the message box of a normal chat: why it's here, or when it comes back, then Koji's answer buttons. */
export function markHint(i: TaskItem): string {
  const x = i.extra ?? {}, at = i.status === 'later' ? x.until : new Date(x.remind ?? '').getTime() > Date.now() ? x.remind : '';
  const text = at ? `${i.status === 'later' ? 'Back' : 'Reminds you'} ${esc(whenIn(at))}${i.repeat ? `, ${esc(REPEAT_WORD[i.repeat] ?? i.repeat)}` : ''}`
    : x.ask ? `<span class="font-medium text-amber-800 dark:text-amber-300">Needs you:</span> ${esc(i.title)}` : 'You asked to see this again. A reply clears it.';
  return `<p class="basis-full px-1 text-sm text-stone-600 dark:text-stone-400">${text}</p>`;
}

// ---- Later: tomorrow, next week, or a day (a thread's bar and the stack) ----

const shortDay = (v: string) => `${new Date(v).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, 9am`;
/** `dateId`: the id for the date box. `until`: when it comes back now, if it's parked. */
export function laterHtml(dateId: string, until?: string): string {
  const now = Date.now(), t = tomorrow(now), w = nextWeek(now);
  return `<p class="px-3 pb-1 pt-1.5 text-xs text-stone-500">Bring it back</p>
      ${[['Tomorrow', t], ['Next week', w]].map(([l, v]) => `<button type="button" class="menu-item" data-one-later="${v}"><span class="flex items-baseline justify-between gap-3"><span>${l}</span><span class="text-xs text-stone-500">${esc(shortDay(v))}</span></span></button>`).join('')}
      <div class="mt-1 flex items-center gap-2 border-t border-stone-200 px-3 py-2 dark:border-stone-800"><input type="date" id="${dateId}" aria-label="Pick a date" min="${t.slice(0, 10)}" value="${(until || w).slice(0, 10)}" class="input min-w-0 flex-1 px-2 py-1.5 sm:text-sm" /><button type="button" class="btn px-2.5 py-1.5" data-one-date>Set</button></div>`;
}
/** What a tap in that menu asks for, or null. */
export function laterPick(el: HTMLElement, dateId: string): string | null {
  const at = (el.closest('[data-one-later]') as HTMLElement | null)?.dataset.oneLater;
  if (at) return at;
  if (!el.closest('[data-one-date]')) return null;
  const d = $(dateId) as HTMLInputElement;
  if (!d.value) { toast('Pick a date first'); return null; }
  if (d.value < d.min) { toast('Pick a day after today'); return null; }
  return `${d.value}T09:00`;
}

// ---- Actions ----

/** POST to the inbox API. Returns the answer, or null after saying what went wrong. */
async function api(body: object): Promise<Record<string, any> | null> {
  const r = await fetch('/api/inbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (r?.status === 401) { location.href = '/login'; return null; }
  const j = await r?.json().catch(() => null);
  if (!r?.ok || !j) { toast(j?.error ?? 'Could not reach the app. Nothing changed.'); return null; }
  return j;
}

/** Say something on a task: it becomes a message in the task's thread. Returns the chat's id, or null if it wasn't sent. */
export async function answerTask(slug: string, m: { text: string; choice?: string }): Promise<string | null> {
  const j = await api({ action: 'answer', slug, ...m });
  if (!j) return null;
  if (j.saved) toast(`Saved on the task. ${AGENT} gets to it later: ${j.saved}`);
  else if (j.queued) toast('Queued: it runs as soon as there’s room');
  return j.chat;
}

export function mountOneList(page: Page) {
  const run = async (body: object, msg: string, undo?: () => Promise<unknown>, after?: () => void) => {
    const j = await api(body);
    if (!j) return null;
    after?.();
    await page.reload();
    toast(typeof j.next === 'string' ? `Done for now. Next one ${whenIn(j.next)}` : msg, undo && { label: 'Undo', run: async () => { await undo(); await page.reload(); } });
    return j;
  };
  /** The open task as its file is right now. The page can be a moment behind, and Undo must put back what was really there. */
  const fresh = async (): Promise<TaskItem | null> => {
    const i = page.item();
    if (!i) return null;
    const r = await fetch(`/api/inbox?slug=${encodeURIComponent(i.slug)}`).catch(() => null);
    if (!r?.ok) { toast(r?.status === 404 ? 'That task is gone' : 'Could not reach the app. Nothing changed.'); return null; }
    return (await r.json()).item;
  };
  /** Put a task back to how it was before Done or Later. */
  const putBack = (i: TaskItem, rolled: boolean) => rolled
    ? api({ action: 'schedule', slug: i.slug, remind: i.extra?.remind ?? '', repeat: i.repeat })
    : api({ action: 'change', slug: i.slug, status: i.status, ...(i.status === 'later' ? { until: i.extra?.until } : {}) });
  const done = async (i: TaskItem) => {
    let rolled = false; // a repeat only ended its round, so Undo moves its time back instead
    const j = await run({ action: 'change', slug: i.slug, status: 'done' }, i.mark && page.isMain() ? 'Cleared' : 'Done and archived', () => putBack(i, rolled), i.mark && page.isMain() ? undefined : () => page.leave({ slug: i.slug }));
    rolled = !!j?.next && i.status === 'open';
  };
  const later = (i: TaskItem, until: string) => run({ action: 'change', slug: i.slug, status: 'later', until }, `Back ${whenIn(until)}`, () => putBack(i, false), () => page.leave({ slug: i.slug }));
  /** Later or a reminder on a normal chat makes its small item; Undo takes that away again. */
  const mark = async (chat: string, t: { until?: string; remind?: string; repeat?: string }, msg: string) => {
    let slug = '';
    const j = await run({ action: 'mark', chat, ...t }, msg, () => api({ action: 'unmark', slug }), t.until ? () => page.leave({ id: chat }) : undefined);
    slug = j?.slug ?? '';
  };
  const unmark = (i: TaskItem, msg: string) => {
    const chat = page.chat(), t = i.status === 'later' ? { until: i.extra?.until } : { remind: i.extra?.remind, repeat: i.repeat };
    return run({ action: 'unmark', slug: i.slug }, msg, () => api({ action: 'mark', chat, ...t }));
  };

  const toggle = (id: string, open = $(id).classList.contains('hidden')) => {
    $(id).classList.toggle('hidden', !open);
    if (id === 'later-panel') $('task-later').setAttribute('aria-expanded', String(open));
  };
  let draft = ''; // a normal chat: a day picked whose time has passed, until a later time is picked too
  const drawWhen = (i: TaskItem | null) => { $('when-panel').innerHTML = whenPop(i?.extra?.remind ?? draft, i?.repeat ?? '', i?.for === 'koji'); };
  const close = () => { toggle('later-panel', false); toggle('when-panel', false); };

  $('task-done').onclick = async () => { const i = await fresh(); if (i) done(i); };
  $('task-reopen').onclick = () => { const i = page.item(); if (i) run({ action: 'change', slug: i.slug, status: 'open' }, 'Open again'); };
  $('task-later').onclick = () => {
    const i = page.item();
    if (!i && !page.plain()) return;
    $('later-panel').innerHTML = laterHtml('later-date', i?.status === 'later' ? i.extra?.until : undefined);
    toggle('when-panel', false); toggle('later-panel');
  };
  $('later-panel').addEventListener('click', async (e) => {
    const at = laterPick(e.target as HTMLElement, 'later-date');
    if (!at) return;
    close();
    const chat = page.plain();
    if (chat) return void mark(chat, { until: at }, `Back ${whenIn(at)}`);
    const i = await fresh();
    if (i) later(i, at);
  });
  $('task-when').onclick = () => { const i = page.item(); draft = ''; if (i || page.plain()) setTimeout(() => { drawWhen(i); toggle('later-panel', false); toggle('when-panel', true); }); };
  $('when-panel').addEventListener('click', async (e) => {
    e.stopPropagation(); // a tap redraws the panel, and the page's "outside closes it" check would then close it
    const b = (e.target as HTMLElement).closest('[data-w]') as HTMLElement | null;
    const chat = page.plain();
    if (b && chat) {
      const r = applyWhen(b.dataset.w!, b.dataset.v ?? '', draft, '');
      draft = r.at;
      if (r.at && new Date(r.at).getTime() <= Date.now()) return drawWhen(null);
      if (r.close) toggle('when-panel', false);
      if (r.at) await mark(chat, { remind: r.at }, `Reminds you ${whenIn(r.at)}`);
      if (!r.close && page.item()) drawWhen(page.item());
      return;
    }
    const i = b && await fresh(); // two quick taps (a day, then a time) build on each other
    if (!i) return;
    const r = applyWhen(b.dataset.w!, b.dataset.v ?? '', i.extra?.remind ?? '', i.repeat);
    const repeat = r.at ? r.repeat : '';
    if (r.close) toggle('when-panel', false);
    if (!r.at && i.mark && !i.extra?.ask) return void unmark(i, 'Reminder cleared'); // a normal chat with no time has nothing to wait for
    await run({ action: 'schedule', slug: i.slug, remind: r.at, repeat }, r.at ? `${i.for === 'koji' ? 'Runs' : 'Reminds you'} ${whenIn(r.at)}${repeat ? `, ${REPEAT_WORD[repeat]}` : ''}` : 'Schedule cleared');
    const now = page.item();
    if (!r.close && now) drawWhen(now);
  });
  $('task-stop').onclick = async () => {
    const i = await fresh();
    if (i) run({ action: 'stop-repeat', slug: i.slug }, 'Stopped repeating', async () => {
      if (i.status === 'open') await api({ action: 'change', slug: i.slug, status: 'open' }); // between rounds, stopping also closed it
      await putBack(i, true);
    });
  };
  $('task-wake').onclick = async () => { const i = await fresh(); if (i?.mark && !i.extra?.ask) void unmark(i, 'Back in your threads'); else if (i) run({ action: 'change', slug: i.slug, status: 'open' }, 'Back now', () => putBack(i, false)); };
  $('task-run').onclick = async () => {
    const i = page.item();
    if (!i) return;
    const r = await fetch('/api/control', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'run', job: 'beat', slug: i.slug }) }).catch(() => null);
    const j = await r?.json().catch(() => null);
    toast(r?.ok ? `${AGENT} works on it, now or when the current job ends` : j?.error ?? 'Could not start it');
    await page.reload();
  };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  document.addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (!el.closest('#task-acts')) toggle('later-panel', false);
    if (!el.closest('#chat-menu')) toggle('when-panel', false);
    const row = el.closest('[data-task]') as HTMLElement | null;
    if (row && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); return page.open(row.dataset.task!); }
    const i = page.item();
    if (el.closest('[data-one-card]') && i) { cardOpen.set(i.slug, el.closest('[data-one-card]')!.getAttribute('aria-expanded') !== 'true'); return page.redraw(); }
    if (el.closest('[data-one-updates]') && i) { allUpdates.add(i.slug); return page.redraw(); }
    if (el.closest('[data-one-needs]')) allNeeds = !allNeeds;
    else if (el.closest('[data-one-fold]')) { needsFolded = !needsFolded; localStorage.setItem('koji.needsFolded', needsFolded ? '1' : '0'); }
    else return;
    page.redraw();
  });
  // A reminder or a return time that passes moves its row, with the page just sitting there
  setInterval(() => { if (oneOn() && !document.hidden && page.tasks().length) page.redraw(); }, 60_000);

  /** Header buttons and menu lines for the open thread's task (null: a plain chat, so all of them hide). */
  return function syncActions(i: TaskItem | null, hasChat: boolean, busy: boolean) {
    const live = !!i && i.status !== 'done', plain = !i && !!page.plain();
    const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);
    show('task-acts', live || plain || (!!i && !hasChat));
    show('task-done', live); show('task-later', live || plain); show('task-reopen', !!i && !live && !hasChat);
    show('task-when', plain || (live && i!.status !== 'later'));
    $('task-when').textContent = plain || i?.mark ? 'Remind me…' : 'Schedule…';
    show('task-stop', live && !!i!.repeat);
    show('task-wake', !!i && i.status === 'later');
    show('task-run', !!i && !i.mark && i.status === 'open' && !busy);
    $('task-done').title = i?.mark && page.isMain() ? 'Clear the question; the thread stays' : i?.repeat ? 'This round is done; it comes back next time' : 'Finish it: the thread is archived';
    if (!live && !plain) close();
  };
}
