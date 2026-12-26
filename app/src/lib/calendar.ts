// What the calendar shows on which day (projects/koji-app/plans/10-one-list.md, step 5). No Node imports: the page runs it.
// Checked by app/calendar-test.mjs.
import { ms, dayKey, type TaskRow } from './one-list';
import { parseRepeat, roundsIn } from './repeat';

export interface CalEvent {
  at: number;
  t: TaskRow;
  kind: 'due' | 'user' | 'koji'; // a deadline, back to the user, or a run of Koji's
  often: boolean; // runs many times that day: `at` is the first
}

/** Everything ahead in [from, to), by day. A repeat is on every day it will come round; what already passed is in Needs you, not here. */
export function daysOf(tasks: TaskRow[], from: number, to: number, now: number): Map<string, CalEvent[]> {
  const all: CalEvent[] = [], today = dayKey(now);
  const add = (e: CalEvent) => { if (e.at >= from && e.at < to) all.push(e); };
  for (const t of tasks) {
    if (t.status === 'done') continue;
    const due = ms(t.due);
    if (due && dayKey(due) >= today) add({ at: due, t, kind: 'due', often: false });
    let after = now;
    if (t.status === 'later') {
      const back = ms(t.until);
      if (!back) continue; // gets a date within a minute
      if (back > now) add({ at: back, t, kind: t.for, often: false });
      after = Math.max(now, back); // rounds before that are slept through
    }
    const start = ms(t.remind), repeat = parseRepeat(t.repeat);
    if (!start) continue;
    // `owner` has it back by the next round
    const kind = t.owner ? (t.owner === 'koji' ? 'koji' : 'user') : t.for, often = repeat === 'min' || repeat === 'hour';
    const rounds = repeat ? roundsIn(new Date(start), repeat, Math.max(after, from - 1), to, Number(t.monthday) || undefined) : start > after ? [start] : [];
    for (const at of rounds) add({ at, t, kind, often });
  }
  const days = new Map<string, CalEvent[]>();
  all.sort((a, b) => Number(b.kind === 'due') - Number(a.kind === 'due') || a.at - b.at || a.t.title.localeCompare(b.t.title));
  for (const e of all) { const k = dayKey(e.at); days.set(k, [...(days.get(k) ?? []), e]); }
  return days;
}

/** The weeks a month's page shows, Sunday first: whole weeks, so it can start and end in the months around it. */
export function monthDays(year: number, month: number): Date[] {
  const lead = new Date(year, month, 1).getDay(), days = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => new Date(year, month, 1 - lead + i));
}

/** "2027-01" or "2027-01-15" from a link → the month to show and the day picked. Anything else, or the past: this month. */
export function calAt(v: string, now: number): { month: Date; day: string | null } {
  const today = dayKey(now), m = v.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?$/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3] ?? 1)), k = dayKey(d.getTime());
    if (k.startsWith(v) && k.slice(0, 7) >= today.slice(0, 7)) return { month: new Date(d.getFullYear(), d.getMonth(), 1), day: m[3] && k >= today ? k : null };
  }
  const n = new Date(now);
  return { month: new Date(n.getFullYear(), n.getMonth(), 1), day: null };
}
