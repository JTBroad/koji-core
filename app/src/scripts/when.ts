// The inbox's When picker: quick times, a day, a time and a repeat, all as quiet chips instead of the browser's
// date and select inputs. Values are local "YYYY-MM-DDTHH:MM", the same string the old datetime-local input gave.
import { esc } from './ui';
import { line } from './composer';

export const REPEAT_WORD: Record<string, string> = { min: 'every minute', hour: 'hourly', day: 'daily', week: 'weekly', month: 'monthly' };
export const CLOCK = line('<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />');
/** An alarm clock: the row's Snooze button, so it doesn't read as the meta line's time */
export const SNOOZE = line('<circle cx="12" cy="13" r="7.5" /><path d="M12 9.5v3.5l2 1.5M5 3.5 2.5 6M19 3.5 21.5 6" />');

const pad = (n: number) => String(n).padStart(2, '0');
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const dayAt = (days: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
/** "6pm", "6:30pm" */
const clock = (d: Date) => `${d.getHours() % 12 || 12}${d.getMinutes() ? `:${pad(d.getMinutes())}` : ''}${d.getHours() < 12 ? 'am' : 'pm'}`;

/** "6pm" today, "Tomorrow 9am", "Mon 3 9am" further out. */
export function whenText(at: string) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return at;
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return clock(d);
  if (days === 1) return `Tomorrow ${clock(d)}`;
  return `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} ${clock(d)}`;
}

/** Quick times: [label, value]. Also the row's Snooze menu. */
export function presets(): [string, string][] {
  const now = new Date(), out: [string, string][] = [];
  const soon = new Date(now.getTime() + 3_600_000); soon.setMinutes(Math.ceil(soon.getMinutes() / 5) * 5, 0, 0);
  out.push(['In 1 hour', local(soon)]);
  if (now.getHours() < 17) out.push(['Tonight 6pm', local(dayAt(0, 18))]);
  out.push(['Tomorrow 9am', local(dayAt(1, 9))]);
  if (now.getDay() !== 0) out.push(['Monday 9am', local(dayAt((8 - now.getDay()) % 7 || 7, 9))]); // on a Sunday that's tomorrow 9am
  return out;
}
const TIMES = [8, 9, 12, 15, 18, 20];

/** The pop's inside. `agent`: an agent run can't repeat every minute (each run costs money). */
export function whenPop(at: string, repeat: string, agent: boolean) {
  const opt = (w: string, v: string, label: string, on = false) => `<button type="button" class="qopt" data-w="${w}" data-v="${esc(v)}" aria-pressed="${on}">${esc(label)}</button>`;
  const row = (label: string, body: string) => `<div class="label px-1 pb-1 pt-2.5">${label}</div><div class="flex flex-wrap gap-1">${body}</div>`;
  const days = Array.from({ length: 7 }, (_, n) => {
    const d = dayAt(n, 12), v = local(d).slice(0, 10);
    return opt('day', v, n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : `${d.toLocaleDateString([], { weekday: 'short' })} ${d.getDate()}`, at.startsWith(v));
  }).join('');
  const times = TIMES.map((h) => opt('time', `${pad(h)}:00`, clock(dayAt(0, h)), at.slice(11) === `${pad(h)}:00`)).join('');
  const reps = ['', ...Object.keys(REPEAT_WORD).filter((r) => !agent || r !== 'min')].map((r) => opt('rep', r, r ? REPEAT_WORD[r] : 'once', repeat === r)).join('');
  return `<div class="flex flex-wrap gap-1">${presets().map(([l, v]) => opt('at', v, l, at === v)).join('')}</div>
    ${row('Day', days)}${row('Time', times)}${at ? row('Repeat', reps) : ''}
    ${at ? `<div class="mt-2.5 flex items-center justify-between px-1 text-xs text-stone-500"><span>${esc(whenText(at))}${repeat ? `, ${esc(REPEAT_WORD[repeat] ?? repeat)}` : ''}</span><button type="button" class="quiet-act" data-w="clear" data-v="">Clear</button></div>` : ''}`;
}

/** A tap in the pop → the new time and repeat, and whether the pop should close. */
export function applyWhen(w: string, v: string, at: string, repeat: string): { at: string; repeat: string; close: boolean } {
  if (w === 'clear') return { at: '', repeat: '', close: true };
  if (w === 'at') return { at: v, repeat, close: true };
  if (w === 'rep') return { at, repeat: v, close: false };
  if (w === 'day') return { at: `${v}T${at.slice(11) || '09:00'}`, repeat, close: false };
  // A time with no day yet: today, or tomorrow if that time has passed.
  let next = `${at.slice(0, 10) || local(new Date()).slice(0, 10)}T${v}`;
  if (!at && new Date(next) < new Date()) next = `${local(dayAt(1, 12)).slice(0, 10)}T${v}`;
  return { at: next, repeat, close: false };
}
