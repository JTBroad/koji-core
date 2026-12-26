import path from 'node:path';
import { listInbox, getItem, moveSchedule, wakeItem, giveReturnDate, untilTime, isMark, type InboxItem } from './inbox';
import { notify } from './push';
import { showThread } from './chats';
import { STATE_DIR, readJson, writeJson } from './paths';
import { getControl } from './control';
import { isQuiet } from './heartbeat';
import { KOJI_SOURCES, reachOutRules, sentToday, countOne } from './reachout';

// An open inbox item with `remind: 2026-10-06T18:00` (local time) sends a push once that time
// passes. What was already sent is kept in state/reminded.json, so a restart never repeats one.
// Change the time on an item and it fires again.

const FILE = path.join(STATE_DIR, 'reminded.json');

const plain = (md: string) => md.replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim();

/** Where a push about this item goes: its thread (the page finds the chat, if it has one). And its text. */
const linkOf = (i: InboxItem) => `/chat?task=${encodeURIComponent(i.slug)}`;
const textOf = (i: InboxItem) => (isMark(i) ? i.body.split(/\n\s*\n/)[0] : i.body);

export async function sendDueReminders() {
  const sent = readJson<Record<string, string>>(FILE, {});
  let changed = false;
  const due = listInbox()
    .filter((i) => i.extra?.remind && i.status === 'open' && i.for === 'user' && sent[i.slug] !== i.extra.remind)
    .filter((i) => { const t = new Date(i.extra!.remind).getTime(); return !Number.isNaN(t) && t <= Date.now(); })
    .sort((a, b) => new Date(a.extra!.remind).getTime() - new Date(b.extra!.remind).getTime());
  for (const i of due) {
    const when = i.extra!.remind;
    const kojis = KOJI_SOURCES.includes(i.from ?? '');
    if (kojis) {
      const hb = getControl().heartbeat;
      const rules = reachOutRules();
      if (rules.holdInQuiet && isQuiet(hb)) continue;                                     // waits until quiet hours end
      if (rules.maxPerDay != null && sentToday(hb.timeZone) >= rules.maxPerDay) continue; // waits for tomorrow
    }
    sent[i.slug] = when; // mark first: a failed send is not retried every minute
    changed = true;
    showThread(i.slug);
    // A re-ask (dream cycle) shows its own line; an item with choices gets Later instead of Done, so a tap can't close a question unanswered.
    const last = i.updates.at(-1)?.replace(/^\S+ \(koji\):\s*/, '') ?? '';
    const text = last.startsWith('re-ask:') ? `Still useful? ${last.slice(7).trim()}` : textOf(i);
    await notify(i.title, plain(text).slice(0, 160), linkOf(i), i.slug, { choices: !!i.extra?.choices });
    if (kojis) countOne(getControl().heartbeat.timeZone);
  }
  if (changed) writeJson(FILE, sent);
}

// A parked item (`status: later`) opens again when its `until:` passes (lib/inbox.ts). Its push is separate: the item is back on
// time, but the push waits out quiet hours, and everything that came back by then shares one. The user chose the date, so it
// doesn't count toward the daily cap. state/woken.json holds the slugs still owed a push.

const WOKEN = path.join(STATE_DIR, 'woken.json');

/** Open the parked items whose time has come, and give the ones without a time one. Returns the paths changed. */
export function wakeLater(now = Date.now()): string[] {
  const parked = listInbox().filter((i) => i.status === 'later');
  const paths = parked.filter((i) => Number.isNaN(untilTime(i.extra?.until))).map((i) => giveReturnDate(i, now));
  const due = parked.filter((i) => untilTime(i.extra?.until) <= now);
  const users = due.filter((i) => i.for === 'user');
  if (users.length) {
    // Before the items open, so a crash in between can't lose the push. An old `remind:` counts as sent, or it would push again next to this one.
    const old = users.filter((i) => new Date(i.extra?.remind ?? '').getTime() <= now);
    if (old.length) writeJson(FILE, { ...readJson<Record<string, string>>(FILE, {}), ...Object.fromEntries(old.map((i) => [i.slug, i.extra!.remind])) });
    writeJson(WOKEN, [...new Set([...readJson<string[]>(WOKEN, []), ...users.map((i) => i.slug)])]);
  }
  for (const i of due) { paths.push(wakeItem(i)); showThread(i.slug); }
  return paths;
}

/** One push for what came back: the item itself, or a count when there are several. */
export async function sendWakePush(now = Date.now()) {
  const slugs = readJson<string[]>(WOKEN, []);
  if (!slugs.length || (reachOutRules().holdInQuiet && isQuiet(getControl().heartbeat, new Date(now)))) return;
  writeJson(WOKEN, []); // first: a failed send is not retried every minute
  const items = slugs.map((s) => getItem(s)).filter((i): i is InboxItem => i?.status === 'open' && i.for === 'user');
  if (items.length === 1) {
    const [i] = items;
    await notify(i.title, plain(textOf(i)).slice(0, 160), linkOf(i), i.slug, { choices: !!i.extra?.choices });
  } else if (items.length) {
    await notify(`${items.length} items are back from Later`, items.map((i) => i.title).join(' · ').slice(0, 160), '/chat');
  }
}

// A task for Koji with `remind:` is a scheduled run: once its time passes, the clock starts a beat on it (lib/engine.ts)
// instead of a push. state/scheduled.json keeps which time each item last ran for, so a time runs once even if the
// item stays open. With `repeat:`, the item stays open and its time moves forward one period after each start.

const SCHEDULED = path.join(STATE_DIR, 'scheduled.json');

// A scheduled run that stopped on a plan limit did no work, so it runs again after the limit resets.
// Kept here as slug -> when to retry, the time it missed, and the item's remind: then. Changing the item's time,
// parking it or closing it cancels the retry.
const RETRIES = path.join(STATE_DIR, 'scheduled-retry.json');
type Retry = { at: string; missed: string; remind: string };
const LIMIT_WAIT_MS = 6 * 3600_000; // when the harness didn't say when the limit resets

/** After a scheduled run stopped on a plan limit: note when to run it again. */
export function retryScheduled(slug: string, missed: string, resetAt?: string | null, now = Date.now()) {
  const remind = getItem(slug)?.extra?.remind;
  if (!remind) return;
  const reset = resetAt ? new Date(resetAt).getTime() + 60_000 : NaN;
  const at = new Date(reset > now ? reset : now + LIMIT_WAIT_MS).toISOString();
  writeJson(RETRIES, { ...readJson<Record<string, Retry>>(RETRIES, {}), [slug]: { at, missed, remind } });
}

/** The time a due item is running for: the one it missed when this is a retry, else its own. */
export function scheduledFor(i: InboxItem): string {
  const r = readJson<Record<string, Retry>>(RETRIES, {})[i.slug];
  return r && r.remind === i.extra?.remind ? r.missed : i.extra!.remind;
}

/** Open tasks for Koji whose scheduled time has passed and hasn't run yet, oldest time first. */
export function dueScheduled(now = Date.now()) {
  const ran = readJson<Record<string, string>>(SCHEDULED, {});
  const retries = readJson<Record<string, Retry>>(RETRIES, {});
  return listInbox()
    .filter((i) => i.status === 'open' && i.for === 'koji' && i.extra?.remind)
    .filter((i) => {
      const r = retries[i.slug];
      if (r && r.remind === i.extra!.remind && new Date(r.at).getTime() <= now) return true;
      const t = new Date(i.extra!.remind).getTime();
      return ran[i.slug] !== i.extra!.remind && !Number.isNaN(t) && t <= now;
    })
    .sort((a, b) => new Date(a.extra!.remind).getTime() - new Date(b.extra!.remind).getTime());
}

/** After a scheduled run starts: remember it, and move a repeating task's time forward. Returns a path to commit, if any. */
export function scheduledStarted(i: InboxItem, now = Date.now()): string | null {
  const when = i.extra?.remind ?? '';
  const { [i.slug]: retry, ...rest } = readJson<Record<string, Retry>>(RETRIES, {});
  if (retry) writeJson(RETRIES, rest);
  if (new Date(when).getTime() > now) return null; // a retry: the time already moved forward when the first try started
  writeJson(SCHEDULED, { ...readJson<Record<string, string>>(SCHEDULED, {}), [i.slug]: when });
  return moveSchedule(i.slug, now);
}
