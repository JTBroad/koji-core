import path from 'node:path';
import { listInbox, setSchedule, type InboxItem } from './inbox';
import { parseRepeat, nextRemind } from './repeat';
import { notify } from './push';
import { STATE_DIR, readJson, writeJson } from './paths';
import { getControl } from './control';
import { isQuiet } from './heartbeat';
import { KOJI_SOURCES, reachOutRules, sentToday, countOne } from './reachout';

// An open inbox item with `remind: 2026-10-06T18:00` (local time) sends a push once that time
// passes. What was already sent is kept in state/reminded.json, so a restart never repeats one.
// Change the time on an item and it fires again.

const FILE = path.join(STATE_DIR, 'reminded.json');

const plain = (md: string) => md.replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim();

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
    // A re-ask (dream cycle) shows its own line; an item with choices gets Later instead of Done, so a tap can't close a question unanswered.
    const last = i.updates.at(-1)?.replace(/^\S+ \(koji\):\s*/, '') ?? '';
    const text = last.startsWith('re-ask:') ? `Still useful? ${last.slice(7).trim()}` : i.body;
    await notify(i.title, plain(text).slice(0, 160), `/inbox?i=${encodeURIComponent(i.slug)}`, i.slug, { choices: !!i.extra?.choices });
    if (kojis) countOne(getControl().heartbeat.timeZone);
  }
  if (changed) writeJson(FILE, sent);
}

// A task for Koji with `remind:` is a scheduled run: once its time passes, the clock starts a beat on it (lib/engine.ts)
// instead of a push. state/scheduled.json keeps which time each item last ran for, so a time runs once even if the
// item stays open. With `repeat:`, the item stays open and its time moves forward one period after each start.

const SCHEDULED = path.join(STATE_DIR, 'scheduled.json');

/** Open tasks for Koji whose scheduled time has passed and hasn't run yet, oldest time first. */
export function dueScheduled(now = Date.now()) {
  const ran = readJson<Record<string, string>>(SCHEDULED, {});
  return listInbox()
    .filter((i) => i.status === 'open' && i.for === 'koji' && i.extra?.remind && ran[i.slug] !== i.extra.remind)
    .filter((i) => { const t = new Date(i.extra!.remind).getTime(); return !Number.isNaN(t) && t <= now; })
    .sort((a, b) => new Date(a.extra!.remind).getTime() - new Date(b.extra!.remind).getTime());
}

/** After a scheduled run starts: remember it, and move a repeating task's time forward. Returns a path to commit, if any. */
export function scheduledStarted(i: InboxItem): string | null {
  const when = i.extra?.remind ?? '';
  writeJson(SCHEDULED, { ...readJson<Record<string, string>>(SCHEDULED, {}), [i.slug]: when });
  const repeat = parseRepeat(i.extra?.repeat);
  const next = repeat && nextRemind(when, repeat);
  if (!next) return null;
  const res = setSchedule(i.slug, { remind: next, repeat: repeat! }, 'koji', `ran on schedule (${when.replace('T', ' ')}); next run ${next.replace('T', ' ')}.`);
  return res && typeof res === 'object' ? res.path : null;
}
