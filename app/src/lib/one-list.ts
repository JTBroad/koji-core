// The new chat list's rules: which group a task sits in, its order, and its few words. No Node imports: the page runs this
// too, so a reminder that passes moves its row without a reload. Checked by app/one-list-test.mjs.

/** An inbox item as the list needs it (built by lib/task-rows.ts). Times are local "YYYY-MM-DDTHH:MM", as in the file. */
export interface TaskRow {
  slug: string; title: string; for: 'user' | 'koji'; status: 'open' | 'later' | 'done';
  created: string;
  at: string; // when the file last changed (ISO)
  project: string;
  remind?: string; until?: string; due?: string; repeat?: string; monthday?: string;
  owner?: string; // a repeat someone has for this round only: `remind` is already the next round's
  run: 'working' | 'queued' | null; // a run is on it, or a message waits in its thread
  hold: string | null; // why it can't move yet: "waits on ...", "project x is paused"
  mark?: boolean; // a normal chat that was put away, has a reminder, or that Koji can't go on with (lib/marks.ts)
  idle: boolean; // Koji looked and nothing changed since, so it won't start again by itself
}

export type Bucket = 'needs' | 'upcoming' | 'rest' | 'done';

/** A time from a file in ms; a date alone means 9:00 that day. NaN when missing or unusable. */
export const ms = (v = '') => new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T09:00` : v || NaN).getTime();

/** When it comes back or runs. Null: no time ahead, or the time belongs to the next round. */
export function aheadAt(t: TaskRow, now: number): number | null {
  const at = t.status === 'later' ? ms(t.until) : t.owner ? NaN : ms(t.remind);
  return at > now ? at : null;
}

/** needs = a real ask, now. upcoming = it has a time ahead. rest = Koji's, or waiting on another task. */
export function bucketOf(t: TaskRow, now: number): Bucket {
  if (t.status === 'done') return 'done';
  if (t.run) return 'rest'; // Koji has it right now, whoever's turn it is after
  if (t.status === 'later' || aheadAt(t, now)) return 'upcoming';
  return t.for === 'user' && !t.hold ? 'needs' : 'rest';
}

const DAY = 86_400_000;
const midnight = (n: number) => new Date(n).setHours(0, 0, 0, 0);
/** Calendar days from today: 0 = today, 1 = tomorrow, -1 = yesterday. */
export const daysTo = (at: number, now: number) => Math.round((midnight(at) - midnight(now)) / DAY);

/** Soonest deadline first, then passed reminders (newest first), then the oldest. */
function byUrgency(a: TaskRow, b: TaskRow): number {
  const rank = (t: TaskRow) => (ms(t.due) ? 0 : ms(t.remind) ? 1 : 2);
  const r = rank(a) - rank(b);
  if (r) return r;
  if (rank(a) === 0) return ms(a.due) - ms(b.due) || a.created.localeCompare(b.created);
  if (rank(a) === 1 && !a.owner && !b.owner) return ms(b.remind) - ms(a.remind);
  return a.created.localeCompare(b.created) || a.slug.localeCompare(b.slug);
}

/** One line in Upcoming. Parked items that come back on the same day share a line, so eleven rows can't bury the two that matter. */
export interface UpLine { at: number; items: TaskRow[] }

export function groupTasks(tasks: TaskRow[], now: number): { needs: TaskRow[]; upcoming: UpLine[]; rest: TaskRow[] } {
  const needs: TaskRow[] = [], rest: TaskRow[] = [], upcoming: UpLine[] = [];
  const ahead: [number, TaskRow][] = [];
  for (const t of tasks) {
    const b = bucketOf(t, now);
    if (b === 'needs') needs.push(t);
    else if (b === 'rest') rest.push(t);
    else if (b === 'upcoming') ahead.push([aheadAt(t, now) ?? now, t]); // a Later item with no usable time gets one within a minute
  }
  ahead.sort((a, b) => a[0] - b[0] || a[1].title.localeCompare(b[1].title));
  for (const [at, t] of ahead) {
    const same = t.status === 'later' && upcoming.find((l) => l.items[0].status === 'later' && midnight(l.at) === midnight(at));
    if (same) same.items.push(t); else upcoming.push({ at, items: [t] });
  }
  return { needs: needs.sort(byUrgency), upcoming, rest };
}

/** "2026-12-31", in local time. */
export const dayKey = (at: number) => local(new Date(at)).slice(0, 10);
const pad = (n: number) => String(n).padStart(2, '0');
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const clock = (d: Date) => `${d.getHours() % 12 || 12}${d.getMinutes() ? `:${pad(d.getMinutes())}` : ''}${d.getHours() < 12 ? 'am' : 'pm'}`;
const date = (d: Date, now: number) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(Math.abs(d.getTime() - now) > 300 * DAY ? { year: 'numeric' } : {}) });

/** A time ahead, short enough for a list row: "6pm", "Tomorrow 9am", "Sun 6pm", "Jan 5". */
export function shortWhen(at: number, now: number): string {
  const d = new Date(at), n = daysTo(at, now);
  if (n <= 0) return clock(d);
  if (n === 1) return `Tomorrow ${clock(d)}`;
  return n < 7 ? `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${clock(d)}` : date(d, now);
}

/** Why it's in Needs you: the deadline if it has one, else since when it waits. Only a deadline is `hot` (red). */
export function why(t: TaskRow, now: number): { text: string; hot: boolean } {
  if (ms(t.due)) {
    const n = daysTo(ms(t.due), now);
    return { text: n < 0 ? `${-n} day${n === -1 ? '' : 's'} late` : n === 0 ? 'Due today' : n <= 14 ? `${n} day${n === 1 ? '' : 's'} left` : `Due ${date(new Date(ms(t.due)), now)}`, hot: n <= 14 };
  }
  const reminded = !t.owner && ms(t.remind) <= now;
  const at = reminded ? ms(t.remind) : ms(t.created), n = daysTo(at, now);
  if (!at) return { text: 'Waiting on you', hot: false };
  return { text: n === 0 ? (reminded ? `Since ${clock(new Date(at))}` : 'New today') : `Since ${date(new Date(at), now)}`, hot: false };
}

/** What a task of Koji's is doing, in a word, with the reason for the tooltip. */
export function markOf(t: TaskRow, agent: string): { text: string; tip: string } {
  if (t.run === 'working') return { text: 'Working', tip: `${agent} is on it` };
  if (t.run === 'queued') return { text: 'Queued', tip: 'Your message starts when there is room' };
  if (t.hold) return { text: 'On hold', tip: t.hold[0].toUpperCase() + t.hold.slice(1) };
  if (t.idle) return { text: 'Paused', tip: `${agent} looked and nothing has changed since. A message or Run now starts it again` };
  return { text: 'Queued', tip: `${agent} gets to it in the background` };
}

const morning = (now: number, days: number) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return local(d); };
export const tomorrow = (now: number) => morning(now, 1);
/** Monday 9:00. On a Sunday that would be tomorrow, so it's the Monday after. */
export function nextWeek(now: number): string {
  const day = new Date(now).getDay();
  return morning(now, day === 0 ? 8 : 8 - day);
}

/** What's typed for a new task, as a title and the rest. Files that ride along (archive/uploads/...) never make the title. */
export function splitTask(text: string): { title: string; body: string } {
  const t = text.trim(), said = t.replace(/(^|\s)archive\/uploads\/\S+/g, '$1').trim();
  const line = said.split('\n')[0].replace(/\s+/g, ' ').trim();
  if (!line) return { title: t ? 'Look at the attached file' : '', body: t };
  if (line.length <= 90) return { title: line, body: t === line ? '' : t };
  const cut = line.slice(0, 88), at = cut.lastIndexOf(' ');
  return { title: `${cut.slice(0, at > 40 ? at : 88).replace(/[\s,;:.]+$/, '')}…`, body: t };
}

/** The one-at-a-time stack: what's in it and which one shows. Places are kept for the whole visit, so nothing jumps while you
 *  work through it, and an answer you take back returns to where it was. Answered: the next one shows, or the last one left. */
export function stackAt(order: string[], cur: string | null, needs: string[]): { order: string[]; list: string[]; cur: string | null } {
  const waits = new Set(needs), all = [...order, ...needs.filter((s) => !order.includes(s))];
  const list = all.filter((s) => waits.has(s));
  const show = cur && waits.has(cur) ? cur : all.slice(Math.max(0, cur ? all.indexOf(cur) : 0)).find((s) => waits.has(s)) ?? list.at(-1) ?? null;
  return { order: all, list, cur: show };
}
