import { getControl } from './control';
import { ADAPTERS, unusable, type HarnessId } from './harnesses';
import { canonicalModel } from './models';
import { listProjects, holdReason } from './projects';
import { listInbox, getItem, changeItem, addLine, deleteItem, itemRunner, isMark, type InboxItem } from './inbox';
import { itemHash, setItemSeen, lastByUser } from './scan';
import { listQueue } from './queue';
import { listChats, threadOf, createTaskChat, setArchived, retitleThread, showThread, appendMessage, type ChatMeta } from './chats';
import type { Run } from './runs';

// A task (inbox/<slug>.md) and its thread (the chat with `task: <slug>`). The file stays the truth: every harness reads it
// and git keeps it. What the user says in the thread is written to the file when its turn starts (before that it waits in
// state/queue.json), so a turn that fails leaves the answer where the inbox scan finds it.
// The order rules are checked in app/models/task-model.mjs; keep the two in step.

/** The task's thread, made on first use. It starts on the item's own model, else the heartbeat's. */
export function taskThread(slug: string): ChatMeta | null {
  const item = getItem(slug);
  if (!item) return null;
  const had = threadOf(slug);
  if (had) return had;
  const c = getControl();
  const usable = (r: { harness: string; model: string }) => !unusable(r.harness as HarnessId, c.harnesses) && ADAPTERS[r.harness as HarnessId].models.includes(canonicalModel(r.model));
  const own = itemRunner(item, c.heartbeat);
  const r = usable(own) ? own : c.heartbeat;
  const project = listProjects().find((p) => p.name === item.extra?.project)?.name;
  return createTaskChat(slug, item.title, project, { harness: r.harness as HarnessId, model: canonicalModel(r.model), effort: r.effort ?? null });
}

/** Tasks with a message waiting in their thread. Nothing else may start on them: that turn will handle it. */
export function queuedTasks(): Set<string> {
  const ids = new Set(listQueue().filter((q) => !q.fold).map((q) => q.chatId));
  return new Set(ids.size ? listChats().flatMap((c) => (c.task && ids.has(c.id) ? [c.task] : [])) : []);
}

// ---- One turn in a task's thread ----

export interface TaskTurn {
  slug: string;
  note: string; // goes in front of the message: the task (new session), or what changed on it since
  answer: string | null; // what the user said, as it stands in the file (null: a fold-in, or nothing said yet)
  pick: boolean; // it answered the item's choices, so the item was handed to Koji
  title: string;
  said: string[]; // the (user) lines when the turn started
  hash: string; // the file when the turn started
}

const isUser = (u: string) => /^\S+ \(user\)/.test(u);
const isKoji = (u: string) => /^\S+ \(koji\)/.test(u);
const textOf = (u: string) => u.replace(/^\S+ \(\w+\):\s*/, '');
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Lines in `after` that weren't in `before` (counted, so saying "yes" twice is two lines). */
function added(before: string[], after: string[]): string[] {
  const left = [...before];
  return after.filter((l) => { const i = left.indexOf(l); if (i < 0) return true; left.splice(i, 1); return false; });
}

/** The message settles the item's ask: a choice button, or a page's "Send to Koji". Then the task is Koji's to act on. */
function settles(item: InboxItem, message: string): boolean {
  const labels = (item.extra?.choices ?? '').split('|').map((c) => c.trim()).filter(Boolean);
  return labels.some((l) => message.startsWith(`picked ${l}`)) || message.startsWith('Answers from ');
}

const HOW = (file: string) => `This chat is the thread of one task: ${file}. The user answers here instead of in the inbox, and reads your reply here.
- Their message is already in the file as a (user) line. Don't add it again. "picked <label>" is a tap on a choice button: act on it.
- If it answers or changes the task, do the work, then update the file before you finish (inbox skill): one (koji) line with what you did, \`for:\` = who acts next, \`status: done\` when nothing is left. Re-read the file right before you write to it. Commit by path.
- If it's only a question, answer it and leave the file alone; the app notes that you did.
- More than about 20 minutes of work? Do the first step, write the plan in the file and leave it \`for: koji\`: background beats carry on, and their results land in this chat.
- If an update shows the work is already done, say so instead of doing it again.`;

/** What the model is told about the task this turn. `seen`: how many updates its session already has; null = a new session. */
function taskNote(item: InboxItem, seen: number | null, filePath: string): string {
  const all = listInbox();
  const hold = holdReason(item, all);
  const extra = [
    item.status === 'later' ? `It was parked until ${item.extra?.until ?? 'later'}; this message brought it back. If the user only left a note, park it again (\`status: later\`, the same \`until:\`).` : '',
    item.status === 'done' ? 'It was done; this message reopened it. If nothing is left to do, mark it done again.' : '',
    hold ? `Held: ${hold}. Plan or reply, and only do the work if the user says so here.` : '',
  ].filter(Boolean);
  if (seen == null || item.updates.length < seen) {
    const head = Object.entries({ title: item.title, for: item.for, status: item.status, created: item.created, ...item.extra }).map(([k, v]) => `${k}: ${v}`).join('\n');
    const updates = clip(item.updates.slice(-12).map((u) => `- ${u}`).join('\n'), 8000);
    const older = item.updates.length > 12 ? `(${item.updates.length - 12} older updates are in the file)\n` : '';
    return `[Koji: ${HOW(filePath)}${extra.length ? `\n${extra.join('\n')}` : ''}\n\nThe task as it stands:\n${head}\n\n${clip(item.body, 8000)}\n\nUpdates:\n${older}${updates || '(none)'}]`;
  }
  const news = item.updates.slice(seen);
  if (!news.length && !extra.length) return '';
  return `[Koji: ${news.length ? `new on ${filePath} since your last turn here:\n${clip(news.map((u) => `- ${u}`).join('\n'), 8000)}` : `about ${filePath}:`}${extra.length ? `\n${extra.join('\n')}` : ''}]`;
}

/** Put what the user said on the item: open again if it was parked or done, and Koji's when it settles the ask. Null if there's nothing to write. */
export function recordAnswer(slug: string, message: string): string | null {
  const item = getItem(slug);
  if (!item) return null;
  if (message.trim() === 'continue' && lastByUser(item)) return null; // after a limit stop: the answer it continues is still the last line
  const pick = settles(item, message.trim());
  return changeItem(slug, { update: clip(message.trim(), 5000), for: pick ? 'koji' : undefined, status: item.status === 'open' ? undefined : 'open' })?.path ?? null;
}

/** A turn starts in a task's thread: what to tell the model, and the answer saved to the file. `message` null = a fold-in turn, nothing said. */
export function startTurn(slug: string, message: string | null, seen: number | null, filePath: string): { turn: TaskTurn; path: string | null } | null {
  const before = getItem(slug);
  if (!before) return null; // the task is gone: a plain chat
  const note = taskNote(before, seen, filePath);
  const path = message == null ? null : recordAnswer(slug, message);
  const item = getItem(slug)!;
  const said = item.updates.filter(isUser);
  // An unwritten "continue" goes on with the answer that is still the last line.
  const answer = message == null ? null : path ? clip(message.trim(), 5000).replace(/\s*\r?\n\s*/g, ' ') : textOf(said.at(-1) ?? '').replace(/ \(asked again: [^)]*\)$/, '') || null;
  return { turn: { slug, note, answer, pick: message != null && settles(before, message.trim()), title: item.title, said, hash: itemHash(slug) }, path };
}

/**
 * The turn ended. Success: the file gets a (koji) line if the model left none, and counts as seen, so no scan or beat
 * repeats the answer. Stop: the same, and a pick goes back to the user. Anything else: the answer goes (back) to the end
 * of the file, unseen, so the next inbox scan takes it. `waiting`: another message is queued in this thread.
 */
export function endTurn(t: TaskTurn, result: Run['result'], reply: string, chatId: string, waiting: boolean): { path: string | null; left?: string; seen: number } | null {
  const item = getItem(t.slug);
  if (!item) return null;
  retitleThread(chatId, t.title, item.title);
  const touched = itemHash(t.slug) !== t.hash;
  // The user did something on the item during the turn (a button, another harness): that isn't answered yet, so leave it for the scan.
  const news = added(t.said, item.updates.filter(isUser)).filter((u) => !/^\S+ \(user\): moved to Later/.test(u));
  let path: string | null = null;
  let left: string | undefined;
  if (result === 'success' || result === 'stopped') {
    if (item.status === 'open' && !news.length) {
      const stopped = result === 'stopped';
      if (stopped && t.pick && item.for === 'koji' && !waiting) { item.for = 'user'; path = addLine(item, 'koji', 'stopped in its thread before it was done; back with the user.'); }
      else if (lastByUser(item)) path = addLine(item, 'koji', stopped ? 'stopped in its thread before it was done.' : `answered in its thread: ${clip(reply.replace(/\s+/g, ' ').trim(), 160)}`);
      setItemSeen(t.slug, true);
      // A pick the model answered without closing or moving the task stays open to a beat, or it would sit there for good.
      if (stopped || (!touched && !t.pick)) left = itemHash(t.slug);
    }
  } else if (t.answer && item.status !== 'done') {
    const last = item.updates.at(-1) ?? '';
    if (!isUser(last) || !textOf(last).startsWith(t.answer)) path = addLine(item, 'user', `${t.answer} (asked again: the reply in its thread did not finish)`);
    setItemSeen(t.slug, false);
  }
  const unread = item.updates.findIndex((u) => news.includes(u)); // the model hears about those next time
  return { path, left, seen: unread >= 0 ? unread : item.updates.length };
}

// ---- Background runs ----

/** The updates of the items a beat or scan was given, taken as it starts. */
export const updatesOf = (slugs: string[]): Map<string, string[]> => new Map(slugs.map((s) => [s, getItem(s)?.updates ?? []]));

// The app's own bookkeeping lines: not a result.
const APP_LINE = /^\S+ \(koji\): (?:started on schedule \(|this round is done;|back from Later\.|a new round starts\.|stopped repeating, from the app)/;

/**
 * A beat or scan finished: its new (koji) updates land in each task's thread. A beat makes the thread if there is none;
 * a scan (which also only tags or replies) uses one that exists. No new update means nothing to tell. Returns the chats that got a line.
 */
export function landBackground(before: Map<string, string[]>, run: Pick<Run, 'job' | 'harness' | 'model' | 'effort'>, at: string): string[] {
  const out: string[] = [];
  for (const [slug, was] of before) {
    const item = getItem(slug);
    const lines = item ? added(was, item.updates).filter((u) => isKoji(u) && !APP_LINE.test(u)) : [];
    if (!item || !lines.length) continue;
    const chat = run.job === 'beat' ? taskThread(slug) : threadOf(slug);
    if (!chat) continue;
    appendMessage(chat.id, { time: at, role: 'assistant', ran: true, text: lines.map(textOf).join('\n\n'), harness: run.harness as HarnessId, model: run.model, effort: run.effort });
    showThread(slug);
    out.push(chat.id);
  }
  return out;
}

// ---- Archive = done ----

/** Archiving a task's thread marks the task done (a repeat ends its round); restoring it reopens the task, with the user. Call before the chats change. */
export function closeTasks(ids: string[], archived: boolean): { paths: string[]; slugs: string[]; next: string | null } {
  const out = { paths: [] as string[], slugs: [] as string[], next: null as string | null };
  for (const c of listChats()) {
    if (!c.task || !ids.includes(c.id) || !!c.archived === archived) continue;
    const item = getItem(c.task);
    if (!item || (item.status === 'done') === archived) continue;
    if (isMark(item)) { // a normal chat that was put away: archived with its time, and back as a plain chat
      const path = archived ? changeItem(c.task, { status: 'done' })?.path : deleteItem(c.task);
      if (path) out.paths.push(path);
      continue;
    }
    // Restored: it waits on the user and counts as seen, so nothing starts until they say what they want.
    const res = changeItem(c.task, archived ? { status: 'done' } : { status: 'open', for: 'user' });
    if (!res?.path) continue;
    if (!archived) setItemSeen(c.task, true);
    out.paths.push(res.path);
    out.slugs.push(c.task);
    if (res.next) out.next = res.next;
  }
  return out;
}

/** The user closed or reopened the task itself: its thread leaves or rejoins the list. A repeat that only ended its round stays. */
export function followStatus(slug: string) {
  const item = getItem(slug), chat = threadOf(slug);
  if (chat?.main) return; // it can only carry a question of Koji's; the project keeps its thread
  if (item && chat && item.status !== 'later') setArchived([chat.id], item.status === 'done');
}
