// `repeat:` on an inbox item (see .claude/skills/inbox/SKILL.md). One period, no counts.

export const REPEATS = ['min', 'hour', 'day', 'week', 'month'] as const;
export type Repeat = (typeof REPEATS)[number];

/** The value as a Repeat, or null when it is missing or not one of the five periods. */
export function parseRepeat(raw: string | undefined): Repeat | null {
  const v = raw?.trim().toLowerCase();
  return (REPEATS as readonly string[]).includes(v ?? '') ? (v as Repeat) : null;
}

/** The day of month a monthly time aims for: the remembered `monthday` if `start` is that day cut short by its month, else its own. */
export function monthDay(start: Date, monthday?: number): number {
  const last = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  return monthday && monthday <= 31 && start.getDate() === Math.min(monthday, last) ? monthday : start.getDate();
}

/** Why a `repeat:` value is unusable, or null when it is fine (or absent). Shown to the user, so plain words. */
export function repeatProblem(item: { extra?: Record<string, string> }): string | null {
  const raw = item.extra?.repeat;
  if (raw === undefined) return null;
  if (!parseRepeat(raw)) return `repeat: "${raw}" is not one of ${REPEATS.join(', ')}.`;
  if (Number.isNaN(new Date(item.extra?.remind ?? '').getTime())) return 'repeat: needs a remind: time to move forward.';
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Local YYYY-MM-DDTHH:MM, the format every time in an item uses. */
export const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const LONGEST = { min: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 31 * 86_400_000 };
/** `n` periods after `start`. Month steps keep the day of month (`day`) and clamp: Jan 31 -> Feb 28 -> Mar 31. */
function step(start: Date, repeat: Repeat, n: number, day: number): Date {
  const d = new Date(start);
  if (repeat === 'min') d.setMinutes(d.getMinutes() + n);
  else if (repeat === 'hour') d.setHours(d.getHours() + n);
  else if (repeat === 'day') d.setDate(d.getDate() + n);
  else if (repeat === 'week') d.setDate(d.getDate() + 7 * n);
  else {
    d.setDate(1);
    d.setMonth(start.getMonth() + n);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  }
  return d;
}
/** The first round after `after`; `start` itself is not one. */
function roundAfter(start: Date, repeat: Repeat, after: number, day: number): Date {
  // Jumps close first, so a far month costs no more than next week. 62 steps back covers a clock change on a minute repeat.
  let n = Math.max(1, Math.floor((after - start.getTime()) / LONGEST[repeat]) - 62), d = step(start, repeat, n, day);
  while (d.getTime() <= after) d = step(start, repeat, ++n, day);
  return d;
}

/**
 * The next `remind:` value (local, YYYY-MM-DDTHH:MM) one period after `remind`. If that is still in the past
 * (the item sat open for a while), keep stepping until it is after `now`, so a done item never fires a backlog.
 * `monthday` is the day a clamped time came from, so the 31st goes back to Mar 31 after February.
 * Returns null for a bad repeat or remind.
 */
export function nextRemind(remind: string, repeat: Repeat, now = new Date(), monthday?: number): string | null {
  const start = new Date(remind);
  if (Number.isNaN(start.getTime())) return null;
  return local(roundAfter(start, repeat, now.getTime(), monthDay(start, monthday)));
}

/** Every round after `after` and before `to`, `start` included. A repeat that runs many times a day gives its first one per day. */
export function roundsIn(start: Date, repeat: Repeat, after: number, to: number, monthday?: number): number[] {
  const day = monthDay(start, monthday), out: number[] = [];
  let at = start.getTime() > after ? start.getTime() : roundAfter(start, repeat, after, day).getTime();
  while (at < to) {
    out.push(at);
    const past = repeat === 'min' || repeat === 'hour' ? new Date(at).setHours(24, 0, 0, 0) - 1 : at;
    at = roundAfter(start, repeat, past, day).getTime();
  }
  return out;
}
