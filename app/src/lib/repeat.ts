// `repeat:` on an inbox item (see .claude/skills/inbox/SKILL.md). One period, no counts.

export const REPEATS = ['min', 'hour', 'day', 'week', 'month'] as const;
export type Repeat = (typeof REPEATS)[number];

/** The value as a Repeat, or null when it is missing or not one of the five periods. */
export function parseRepeat(raw: string | undefined): Repeat | null {
  const v = raw?.trim().toLowerCase();
  return (REPEATS as readonly string[]).includes(v ?? '') ? (v as Repeat) : null;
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
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/**
 * The next `remind:` value (local, YYYY-MM-DDTHH:MM) one period after `remind`. If that is still in the past
 * (the item sat open for a while), keep stepping until it is after `now`, so a done item never fires a backlog.
 * Month steps keep the day of month and clamp (Jan 31 -> Feb 28). Returns null for a bad repeat or remind.
 */
export function nextRemind(remind: string, repeat: Repeat, now = new Date()): string | null {
  const start = new Date(remind);
  if (Number.isNaN(start.getTime())) return null;
  const day = start.getDate();
  let d = new Date(start);
  for (let n = 1; n <= 100000; n++) {
    d = new Date(start);
    if (repeat === 'min') d.setMinutes(d.getMinutes() + n);
    else if (repeat === 'hour') d.setHours(d.getHours() + n);
    else if (repeat === 'day') d.setDate(d.getDate() + n);
    else if (repeat === 'week') d.setDate(d.getDate() + 7 * n);
    else {
      d.setDate(1);
      d.setMonth(start.getMonth() + n);
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    }
    if (d.getTime() > now.getTime()) return local(d);
  }
  return null;
}
