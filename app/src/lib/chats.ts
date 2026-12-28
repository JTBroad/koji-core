import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import type { HarnessId } from './harnesses';
import { named } from './identity';
import { canonicalModel } from './models';
import { listProjects } from './projects';
import type { Line } from './say';
export type { HarnessId };

// Chats: a small index (state/chats.json) plus Koji's own archive of every message,
// archive/chats/<YYYY-MM>/<id>.jsonl, the same plain format for every harness.

export interface ChatMeta {
  id: string; // also the harness session id (a UUID), so later messages continue the same conversation
  title: string;
  named?: boolean; // the user renamed it: the first message no longer sets the title
  archived?: boolean; // hidden from the chat list until "Archived" is shown; nothing is deleted
  project?: string; // the project (projects/<name>/) this chat is filed under; the list nests it on that project's card
  pinned?: boolean; // stays at the top of the chat list (a main thread pins its project's card)
  main?: boolean; // this chat is its project's main thread: one rolling chat that starts fresh sessions from projects/<name>/brief.md
  harness: HarnessId;
  model: string;
  effort: string | null;
  created: string;
  updated: string;
  turns: number;
  costUsd: number;
  folder?: string; // workspace folder: the chat runs there (its skills and instructions load) with Koji's identity added. Unset = Koji's own folder.
  dirs?: string[]; // extra folders the chat can read and edit (each run gets --add-dir). Can change any time.
  openedFrom?: string; // the chat whose agent opened this one (app/new-chat.mjs); the page jumps there once
  openedAt?: string; // when an agent last sent the user here (an existing main thread can be opened again); a new value jumps the page
  carry?: string; // text the agent carried over: the page puts it in the composer when it jumps here
  sideOf?: string; // a side chat: its first turn forks this chat's session, so it knows the context but the main chat never sees it
  forkOf?: string; // made by /fork from this chat; turn one forks its session (like sideOf, but the thread is copied)
  forkedUpTo?: number; // how many message lines were copied in; a harness that forked the session already has them
  alongsideOf?: string; // a side-by-side run started from this chat's queue; its answer lands there
  task?: string; // this chat is the thread of inbox/<task>.md (lib/task-threads.ts); one thread per task at most
  feed?: string; // the app itself posts here ("whats-new", lib/whats-new.ts). One thread per feed; unread even before it was ever opened
  voice?: boolean; // the last message came from voice mode, so its reply starts with a spoken part (lib/say.ts)
  landed?: boolean; // its first answer was posted to the main chat (later turns stay here)
  fresh?: string; // after a move: the session id for the next run in the new folder (the chat id is taken by the old folder's session)
  pendingMove?: boolean; // a move happened during a run: that run's end must not mark the new folder's session as seen
  harnessSession?: string; // legacy: Codex's own session id, from before `sessions`
  // One session per harness that has run this chat, so switching back resumes natively.
  // upTo = how many archive messages that harness had seen when its last turn ended.
  // total = the running cost the harness reported at the end of that session's last turn (Claude only, see priorTotal).
  // task = how many of the task file's updates that session has been given (a task's thread only).
  sessions?: Partial<Record<HarnessId, { id: string; upTo: number; total?: number; task?: number }>>;
}

export interface ChatMessage {
  time: string;
  role: 'user' | 'assistant' | 'error' | 'note'; // note: Koji's own marker (e.g. "switched to Codex"), never sent to a harness
  text: string;
  harness?: HarnessId;
  model?: string;
  effort?: string | null;
  costUsd?: number | null;
  followUp?: string; // written on its own after the reply, when a background job ended: that reply's run id (engine.ts, postFollowUp)
  ctx?: number; // tokens the model read for this reply (Claude only): what a cold prompt cache re-reads
  limitResetAt?: string | null; // on an error line: the harness hit its usage limit; when it resets, if known
  limited?: boolean; // on an error line: this was a usage-limit stop
  restart?: boolean; // on a note: sessions were dropped here (a move or a fresh start), so the model's context starts over
  steps?: string[]; // on a reply: its last 40 tool steps (trimmed), shown folded above the answer
  stepCount?: number; // on a reply: how many steps it took in all
  said?: Line[]; // on a reply in voice mode: the part said out loud. `text` starts with the same words, then the details
  link?: string; // on a note: a URL a command asked to open (app/open-url.mjs), never auto-opened
  alongside?: string; // on a landed answer (or failure) in the main chat: the side chat's id
  asked?: string; // on a landed answer: the question the side run was given (first 120 chars)
  reply?: boolean; // on a note: Koji's tool-less reply to an outside result (door-reply.ts), shown like a reply
  ran?: boolean; // on a reply in a task's thread: a background run's result, not an answer. The model gets it as a task update instead
  fold?: boolean; // on a user line: Koji's own fold-in turn, not something the user typed
  foldedUpTo?: number; // on a main chat's reply: side answers before this message line reached the model (set only when the turn succeeded)
}

const INDEX = path.join(STATE_DIR, 'chats.json');
export const ARCHIVE_DIR = path.join(KOJI_HOME, 'archive', 'chats');

export const listChats = (): ChatMeta[] =>
  readJson<ChatMeta[]>(INDEX, []).sort((a, b) => b.updated.localeCompare(a.updated))
    .map((c) => ({ ...c, model: canonicalModel(c.model) })); // a chat saved on an older version shows, and runs, as the current one

export const getChat = (id: string): ChatMeta | null => listChats().find((c) => c.id === id) ?? null;

function saveMeta(meta: ChatMeta) {
  const all = readJson<ChatMeta[]>(INDEX, []).filter((c) => c.id !== meta.id);
  writeJson(INDEX, [...all, meta]);
}

const archiveFile = (meta: ChatMeta) => path.join(ARCHIVE_DIR, meta.created.slice(0, 7), `${meta.id}.jsonl`);

/** Full path to a chat's JSONL archive file, or null if the chat does not exist. */
export function chatArchiveFile(id: string): string | null {
  const meta = getChat(id);
  return meta ? archiveFile(meta) : null;
}

/** An absolute path to an existing folder, as the OS spells it; otherwise an error message. */
export function checkFolder(raw: string): { folder: string } | { error: string } {
  const p = raw.trim();
  if (!path.isAbsolute(p)) return { error: 'Folder must be a full path, like C:\code\my-repo or /home/me/my-repo.' };
  try {
    if (!fs.statSync(p).isDirectory()) return { error: 'That path is a file, not a folder.' };
  } catch {
    return { error: 'That folder does not exist.' };
  }
  return { folder: path.resolve(p) };
}

/** Folders to suggest in the folder box: ones chats already use, then project paths. Up to 20. */
export function suggestFolders(used: string[]): string[] {
  const same = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  const out: string[] = [];
  const add = (p: string) => { if (!same(p, KOJI_HOME) && !out.some((o) => same(o, p))) out.push(p); };
  used.forEach(add);
  for (const p of listProjects()) {
    const f = p.path ? checkFolder(p.path.replace(/^~(?=[\\/])/, os.homedir())) : null;
    if (f && 'folder' in f) add(f.folder);
  }
  return out.slice(0, 20);
}

export function createChat(harness: HarnessId, model: string, effort: string | null, folder?: string, openedFrom?: string): ChatMeta {
  const now = new Date().toISOString();
  const meta: ChatMeta = { id: crypto.randomUUID(), title: 'New chat', harness, model, effort, created: now, updated: now, turns: 0, costUsd: 0, ...(folder ? { folder } : {}), ...(openedFrom ? { openedFrom } : {}) };
  saveMeta(meta);
  return meta;
}

/** A project's main thread: the one it already has, or a new chat marked as it. */
export function mainThread(project: string, harness: HarnessId, model: string, effort: string | null): ChatMeta {
  const had = listChats().find((c) => c.main && c.project === project && !c.archived);
  if (had) return had;
  const meta: ChatMeta = { ...createChat(harness, model, effort), project, main: true, named: true, title: `${project.charAt(0).toUpperCase()}${project.slice(1).replace(/-/g, ' ')} · main thread` };
  saveMeta(meta);
  return meta;
}

/** The thread of an inbox item, archived or not. */
export const threadOf = (slug: string): ChatMeta | null => listChats().find((c) => c.task === slug) ?? null;

/** A new thread for an inbox item. `sessions: {}`: a background result can land before the first message, and a chat with
 *  turns or replies but no `sessions` reads as an old one whose session doesn't exist (same as forkChat). */
export function createTaskChat(slug: string, title: string, project: string | undefined, r: { harness: HarnessId; model: string; effort: string | null }): ChatMeta {
  const meta: ChatMeta = { ...createChat(r.harness, r.model, r.effort), title: title.slice(0, 120), named: true, task: slug, sessions: {}, ...(project ? { project } : {}) };
  saveMeta(meta);
  return meta;
}

/** The thread the app posts a feed into: the one it has, archived or not, or a new one. `sessions: {}` as in createTaskChat. */
export function feedThread(feed: string, title: string, r: { harness: HarnessId; model: string; effort: string | null }): ChatMeta {
  const had = listChats().find((c) => c.feed === feed);
  if (had) return had;
  const meta: ChatMeta = { ...createChat(r.harness, r.model, r.effort), title, named: true, feed, sessions: {} };
  saveMeta(meta);
  return meta;
}

/** This chat is the thread of inbox/<slug>.md from now on. `title`: a chat with nothing said yet takes the task's title. */
export function linkTask(id: string, slug: string, title?: string) {
  const m = getChat(id);
  if (m) saveMeta({ ...m, task: slug, ...(title ? { title: title.slice(0, 120), named: true, sessions: {} } : {}) });
}

/** Where a chat's messages are, from the repo's root. */
export const chatPath = (id: string): string => { const m = getChat(id); return m ? path.relative(KOJI_HOME, archiveFile(m)).split(path.sep).join('/') : ''; };

/** The task's title changed: its thread follows, unless the user renamed the thread. */
export function retitleThread(id: string, from: string, to: string) {
  const m = getChat(id);
  if (m && from !== to && m.title === from.slice(0, 120)) saveMeta({ ...m, title: to.slice(0, 120) });
}

/** The task came back (a reminder, Later, a new result): its archived thread returns to the list. */
export function showThread(slug: string) {
  const c = threadOf(slug);
  if (c?.archived) setArchived([c.id], false);
}

/** The task's file was deleted: its thread stays as a plain chat, so a later task with the same name can't take it over. */
export function dropTask(slug: string) {
  const c = threadOf(slug);
  if (!c) return;
  const { task: _t, ...rest } = c;
  saveMeta(rest);
}

/** An agent sends the user elsewhere (app/new-chat.mjs): a project's main thread (made if missing) or a new loose chat,
 *  with `carry` waiting in its composer. The page jumps there and shows the text; the user presses Send. */
export function sendUserTo(from: ChatMeta, project: string | null, carry: string): ChatMeta {
  const target = project ? mainThread(project, from.harness, from.model, from.effort) : createChat(from.harness, from.model, from.effort, undefined, from.id);
  const meta: ChatMeta = { ...target, openedFrom: from.id, openedAt: new Date().toISOString(), ...(carry ? { carry } : {}) };
  saveMeta(meta);
  return meta;
}

/** Said at the start of every session in a main thread: which project, and to read and keep its brief. */
export function mainPreamble(project: string): string {
  return `[Koji: this chat is the main thread for the project "${project}" (projects/${project}/project.md). Before replying, read projects/${project}/brief.md if it exists. It is the short, current state of the project: where it stands, decisions, open questions. Keep it that way: when something is decided or changes, update brief.md right then (create it if missing, under 60 lines, tight) and commit it by path. A new segment can start at any turn (cache expiry, model switch, full context) with only the brief and the last few turns, so the brief must already hold everything that matters. Topic switches: if the user brings up something that belongs to another project (or to none), don't move on your own. Ask in one line (e.g. "This sounds like it belongs to another project. Move it to that thread?") and stop there. On yes, run \`node "$KOJI_HOME/app/new-chat.mjs" --project <name> --carry "<their message, plus one line of context>"\` (no --project: a new loose chat) and say it's waiting in the composer there. On no, or when the drift is clearly on purpose, keep going here and don't ask again about that topic. A big new subtopic within this project while the context is heavy: update the brief, then run \`node "$KOJI_HOME/app/new-chat.mjs" --fresh\` so the next message starts a new segment, and say so. Other chats filed under this project are listed in state/chats.json with "project": "${project}"; look one up only if it matters. This session may be a fresh start after a rollover, so trust the brief and the catch-up below over guesses.]`;
}

// Main thread rollover: start a fresh session (brief + short catch-up) instead of carrying a heavy context.
// Mid-conversation only when the context is about 75% full. After a gap longer than Claude's prompt cache (1 h),
// the next reply would re-read everything at full price anyway, so any sizable context rolls then.
// Checked when the user sends, so the cut always lands between turns, never inside one. A model or harness switch
// on a main thread also rolls (see switchChat): the old cache is useless to the new model.
const MAIN_WINDOW = 200_000; // tokens: the smallest context window among the models chats run
const MAIN_CACHE_MS = 3600_000; // Claude's prompt cache lifetime
const MAIN_MIN_CTX = 40_000; // below this, re-reading is cheaper than a fresh start's brief + catch-up
export function rolloverReason(meta: ChatMeta): string | null {
  if (!meta.main || !meta.turns || !Object.keys(meta.sessions ?? {}).length) return null;
  const msgs = readMessages(meta.id);
  const last = msgs.at(-1);
  const ctx = [...msgs].reverse().find((m) => m.role === 'assistant')?.ctx ?? 0; // only Claude reports it
  if (ctx >= MAIN_WINDOW * 0.75) return 'the context was about 75% full';
  if (last && Date.now() - new Date(last.time).getTime() > MAIN_CACHE_MS && ctx >= MAIN_MIN_CTX) return 'the cache had expired, so re-reading everything would cost full price';
  return null;
}

/** Why this chat can't get a side chat right now, or null if it can. */
export function sideBlocker(main: ChatMeta, canFork: boolean): string | null {
  if (!canFork) return 'This harness cannot fork a session, so side chats are off here.';
  if (main.sideOf) return 'This is already a side chat.';
  if (!sessionOf(main, main.harness)) return 'Send a first message before asking a side question.';
  return null;
}

/** A side chat of `main`: same harness, model, effort and folder (a fork must run where its session lives). */
export function createSideChat(main: ChatMeta): ChatMeta {
  const now = new Date().toISOString();
  const meta: ChatMeta = {
    id: crypto.randomUUID(), title: `Side: ${main.title}`, harness: main.harness, model: main.model, effort: main.effort,
    created: now, updated: now, turns: 0, costUsd: 0, sideOf: main.id, ...(main.folder ? { folder: main.folder } : {}),
    ...(main.dirs?.length ? { dirs: main.dirs } : {}),
  };
  saveMeta(meta);
  return meta;
}

/** "Open as its own chat": the side chat stays, but no longer belongs to the main one. */
export function detachSideChat(id: string): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  const { sideOf: _s, ...rest } = meta;
  saveMeta(rest);
  return getChat(id);
}

/** Why this chat can't be forked now, or null. `running`: a reply is in progress (fork from a finished reply only). */
export function forkBlocker(src: ChatMeta, running: boolean): string | null {
  if (running) return 'Wait for the reply to finish, then fork.';
  if (!readMessages(src.id).some((m) => m.role === 'assistant' && !m.ran)) return 'Nothing to fork yet: no finished reply.';
  return null;
}

/** /fork: a new chat with this chat's thread up to its last finished reply. Same harness, model, effort, folders. */
export function forkChat(src: ChatMeta, note?: string): ChatMeta {
  const all = readMessages(src.id);
  const lastReply = all.map((m) => m.role).lastIndexOf('assistant');
  const copy = all.slice(0, lastReply + 1);
  const now = new Date().toISOString();
  const meta: ChatMeta = {
    id: crypto.randomUUID(), title: `Fork: ${src.title}`, named: true, harness: src.harness, model: src.model, effort: src.effort,
    created: now, updated: now, turns: 0, costUsd: 0,
    forkOf: src.id, forkedUpTo: copy.length,
    ...(src.folder ? { folder: src.folder } : {}), ...(src.dirs?.length ? { dirs: src.dirs } : {}),
    ...(src.project ? { project: src.project } : {}), // stays under the same project, but is never its main thread
  };
  saveMeta(meta);
  for (const m of copy) appendMessage(meta.id, m);
  appendMessage(meta.id, { time: now, role: 'note', text: note ?? `Forked from "${src.title}". Everything above is a copy; the original chat is unchanged.` });
  // costUsd: copied messages shouldn't double-count the original's spend. sessions {}: the copied user lines bumped turns,
  // and turns > 0 with no sessions reads as an old chat whose session is its own id, so turn one would resume a session that doesn't exist.
  const fresh = { ...getChat(meta.id)!, costUsd: 0, sessions: {} };
  saveMeta(fresh);
  return fresh;
}

/** The message asks to run now / side by side, not after the current reply. The words must open or close the message
 *  ("side by side: what day is it", "check the weather, in parallel"), so a message that only mentions them
 *  ("the side by side chats aren't working") stays a normal one. A negation ("don't", "not") turns it off. */
export function wantsAlongside(text: string): boolean {
  const t = text.toLowerCase().trim();
  if (/\b(don'?t|do not|not|no need to)\s+(run\s+)?(it\s+|this\s+)?(now|side[- ]by[- ]side|alongside|in parallel)/.test(t)) return false;
  const words = String.raw`(run (it |this )?now|side[- ]by[- ]side|alongside|in parallel)`;
  const lead = String.raw`((please|ok|okay|koji|hey koji|(do|run|ask) (it|this))[\s,]+)?`;
  return new RegExp(String.raw`^\W*${lead}${words}\b`).test(t) || new RegExp(String.raw`\b${words}([\s,]+please)?[\s.!?]*$`).test(t);
}

/** A side run: a fork of `main` (copied messages + forked session) that reports back to it. Not started yet. */
export function createAlongside(main: ChatMeta, message: string): ChatMeta {
  const side = forkChat(main, `Running alongside "${main.title}". Its answer also lands there.`);
  const meta = { ...getChat(side.id)!, alongsideOf: main.id, title: `Alongside: ${message.replace(/\s+/g, ' ').trim().slice(0, 50)}` };
  saveMeta(meta);
  return meta;
}

/** The side run's first answer was posted to the main chat; later turns stay in the side chat. */
export function markLanded(id: string) {
  const m = getChat(id);
  if (m) saveMeta({ ...m, landed: true });
}

/** Side answers in this chat that no successful turn has given to the model yet, as one prompt. Null if there are none.
 *  `carry`: they ride along with the user's own message instead of a fold-in turn. `upTo` goes on the reply as foldedUpTo. */
export function foldPrompt(mainId: string, carry = false): { prompt: string; label: string; upTo: number } | null {
  const all = readMessages(mainId);
  const from = Math.max(0, ...all.map((m) => (m.role === 'assistant' && m.foldedUpTo) || 0));
  const landed = all.slice(from).filter((m) => m.alongside && m.role === 'assistant');
  if (!landed.length) return null;
  const parts = landed.map((m, i) => `--- Side run ${i + 1}: "${m.asked ?? ''}" ---\n${m.text.trim()}`);
  const ask = carry
    ? `First take these in, then answer the user's message after them. Mention any file two runs both changed (check their "Files changed:" lines).`
    : `In a few lines: what each one changes for this thread, any file two runs both changed (check their "Files changed:" lines), ` +
      `and the next step. Then do that next step if it's small and reversible.`;
  return {
    label: `Folding in ${landed.length} side-by-side answer${landed.length === 1 ? '' : 's'}`,
    prompt: `[Koji: side-by-side runs finished. Their answers are below and are already shown to the user, so don't repeat them. ${ask}]\n\n${parts.join('\n\n')}`,
    upTo: all.length,
  };
}

/** The session a side chat's or fork's first turn forks from, or undefined when none applies. */
export function forkSource(meta: ChatMeta, h: HarnessId): string | undefined {
  // If the original got a new turn after /fork and before the fork's first turn, its session is ahead of the copy (rare).
  const src = meta.sideOf ? getChat(meta.sideOf) : meta.forkOf ? getChat(meta.forkOf) : null;
  return src ? sessionOf(src, h)?.id : undefined;
}

/** This harness's session on the chat, or null if it hasn't seen the chat yet. Older chats only had their first harness. */
export function sessionOf(meta: ChatMeta, h: HarnessId): { id: string; upTo: number; total?: number; task?: number } | null {
  const s = meta.sessions?.[h];
  if (s) return s;
  return !meta.sessions && h === meta.harness && meta.turns > 0 ? { id: meta.harnessSession ?? meta.id, upTo: Infinity } : null;
}

/** The session id a harness uses the first time it runs this chat (in its current folder). */
export const sessionIdFor = (meta: ChatMeta): string => meta.fresh ?? meta.id;

/** A first turn that fails (usage limit, crash) isn't marked seen, but the harness may have saved its session already,
 *  and Claude refuses to create the same id twice. If the next turn would create it again, give it a new id.
 *  (A brand-new chat resumes its own id instead, see sessionOf, so it's left alone.) */
export function renewSessionId(id: string, h: HarnessId) {
  const meta = getChat(id);
  if (meta && !sessionOf(meta, h)) saveMeta({ ...meta, fresh: crypto.randomUUID() });
}

/** Called when a run ends, whatever the result: a move made during it has now taken effect. */
export function clearPendingMove(id: string) {
  const meta = getChat(id);
  if (!meta?.pendingMove) return;
  const { pendingMove: _p, ...rest } = meta;
  saveMeta(rest);
}

/** The running cost a resumed session starts from. Claude's result reports the whole session's total, earlier turns
 *  included (also after a fork), so a reply's own cost is its total minus this. Chats from before `total` was kept
 *  stored that raw total on each reply, so the last one stands in. 0 for a new session. */
export function priorTotal(meta: ChatMeta, h: HarnessId): number {
  const s = sessionOf(meta, h);
  const from = s ? meta : meta.sideOf ? getChat(meta.sideOf) : meta.forkOf ? getChat(meta.forkOf) : null;
  const ses = s ?? (from ? sessionOf(from, h) : null);
  if (!from || !ses) return 0;
  if (typeof ses.total === 'number') return ses.total;
  const last = readMessages(from.id).filter((m) => m.role === 'assistant' && m.harness === h && typeof m.costUsd === 'number').pop();
  return last?.costUsd ?? 0;
}

/** Record that harness `h` has seen the chat up to now. `sessionId` is only given when the harness picks its own (Codex). */
export function markSeen(id: string, h: HarnessId, sessionId?: string, total?: number, task?: number) {
  const meta = getChat(id);
  if (!meta) return;
  if (meta.pendingMove) return; // the run that just ended was in the old folder: the new folder's session starts clean
  const had = sessionOf(meta, h);
  const sessions = { ...meta.sessions };
  const keep = total ?? had?.total;
  sessions[h] = { id: sessionId ?? had?.id ?? sessionIdFor(meta), upTo: readMessages(id).length, ...(typeof keep === 'number' ? { total: keep } : {}), ...(task != null ? { task } : {}) };
  saveMeta({ ...meta, sessions });
}

/** The harness's running cost moved without a turn (a follow-up after the reply), so the next reply isn't charged for it. */
export function setSessionTotal(id: string, h: HarnessId, total: number) {
  const meta = getChat(id), had = meta && sessionOf(meta, h);
  if (meta && had) saveMeta({ ...meta, sessions: { ...meta.sessions, [h]: { ...had, total } } });
}

/** Change a chat's harness, model, and effort. Keeps the old harness's session so switching back resumes it. */
export function switchChat(id: string, harness: HarnessId, model: string, effort: string | null): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  if (meta.harness === harness && meta.model === model && meta.effort === effort) return meta;
  // Pin the old harness's session now, so the legacy rule in sessionOf() can't hand it to the new one.
  const old = sessionOf(meta, meta.harness);
  const sessions = meta.sessions ?? (old ? { [meta.harness]: { ...old, upTo: readMessages(id).length } } : undefined);
  saveMeta({ ...meta, harness, model, effort, ...(sessions ? { sessions } : {}) });
  // A main thread starts a new segment instead: the brief carries the state, so the new model needn't re-read it all
  if (meta.main && meta.turns && (meta.harness !== harness || meta.model !== model)) {
    return freshStart(id, `New segment: switched to ${model}, so the next reply starts a fresh session from the project brief and a short catch-up. Everything above stays here.`);
  }
  return getChat(id);
}

/** Set or clear (null) a chat's workspace folder. Only before its first message: harness sessions are tied to the folder they started in. */
export function setChatFolder(id: string, folder: string | null): ChatMeta | null {
  const meta = getChat(id);
  if (!meta || meta.turns > 0) return null;
  const { folder: _old, ...rest } = meta;
  saveMeta(folder ? { ...rest, folder } : rest);
  return getChat(id);
}

/** Attach (add) or detach (remove) an extra folder. Works any time: the next run gets it with --add-dir. */
export function setChatDir(id: string, dir: string, attach: boolean): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  const same = (d: string) => d.toLowerCase() === dir.toLowerCase(); // Windows paths are case-insensitive
  const dirs = (meta.dirs ?? []).filter((d) => !same(d));
  if (attach) dirs.push(dir);
  const { dirs: _d, ...rest } = meta;
  saveMeta(dirs.length ? { ...rest, dirs } : rest);
  return getChat(id);
}

/**
 * Move a chat that has started to another folder (null = Koji's own). Harness sessions belong to the folder they began in,
 * so they're dropped: the next message starts a clean session there and gets the chat so far as a handoff.
 */
export function moveChat(id: string, folder: string | null, running = false): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  const { folder: _f, sessions: _s, harnessSession: _h, ...rest } = meta;
  saveMeta({ ...rest, ...(folder ? { folder } : {}), sessions: {}, fresh: crypto.randomUUID(), ...(running ? { pendingMove: true } : {}) });
  appendMessage(id, { time: new Date().toISOString(), role: 'note', restart: true, text: `Moved to ${folder ?? "Koji's own folder"}. The next message starts a fresh session there.` });
  return getChat(id);
}

/**
 * Fresh start (t3code's /clear): same chat, same folder, but the next message starts a new harness session that gets
 * a short handoff (about 16k tokens at most) instead of resuming and re-reading the whole history. Only when idle.
 */
export function freshStart(id: string, note = 'Fresh start. The next message begins a new session with a short catch-up instead of re-reading the whole chat.', running = false): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  const { sessions: _s, harnessSession: _h, ...rest } = meta;
  saveMeta({ ...rest, sessions: {}, fresh: crypto.randomUUID(), ...(running ? { pendingMove: true } : {}) }); // running: this run's end mustn't resume the old session
  appendMessage(id, { time: new Date().toISOString(), role: 'note', restart: true, text: note });
  return getChat(id);
}

/** Rename a chat. An empty name goes back to the automatic one (the first message, or "New chat"). */
export function renameChat(id: string, name: string): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  const t = name.replace(/\s+/g, ' ').trim().slice(0, 60);
  const { named: _n, ...rest } = meta;
  if (t) saveMeta({ ...rest, title: t, named: true });
  else {
    const first = readMessages(id).find((m) => m.role === 'user');
    saveMeta({ ...rest, title: first?.text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'New chat' });
  }
  return getChat(id);
}

/** Whether the next reply is spoken: set by each message the user sends. */
export function setVoice(id: string, on: boolean) {
  const meta = getChat(id);
  if (!meta || !!meta.voice === on) return;
  const { voice: _v, ...rest } = meta;
  saveMeta(on ? { ...rest, voice: true } : rest);
}

/** Archive or restore chats (hidden from the list, nothing deleted). Returns how many changed. */
export function setArchived(ids: string[], archived: boolean): number {
  let n = 0;
  for (const id of ids) {
    const meta = getChat(id);
    if (!meta || !!meta.archived === archived) continue;
    const { archived: _a, ...rest } = meta;
    saveMeta(archived ? { ...rest, archived: true } : rest);
    n++;
  }
  return n;
}

/** Pin or unpin chats: pinned ones stay at the top of the list. Pinning a main thread pins its project's card. */
export function setPinned(ids: string[], pinned: boolean): number {
  let n = 0;
  for (const id of ids) {
    const meta = getChat(id);
    if (!meta || !!meta.pinned === pinned) continue;
    const { pinned: _p, ...rest } = meta;
    saveMeta(pinned ? { ...rest, pinned: true } : rest);
    n++;
  }
  return n;
}

/** File chats under a project (null = loose again). Returns how many changed. */
export function setChatProject(ids: string[], project: string | null): number {
  let n = 0;
  for (const id of ids) {
    const meta = getChat(id);
    if (!meta || (meta.project ?? null) === project) continue;
    const { project: _p, ...rest } = meta;
    saveMeta(project ? { ...rest, project } : rest);
    n++;
  }
  return n;
}

/** Said once per harness session in a folder chat: the folder's own files load by themselves, so this adds who the agent is. */
export function folderPreamble(folder: string): string {
  const read = (f: string) => { try { return fs.readFileSync(path.join(KOJI_HOME, 'brain', f), 'utf8').trim(); } catch { return ''; } };
  return named(`[Workspace chat. You are working in ${folder}. Follow that folder's own instructions and skills for its code, and edit files there.
Your identity and memory live in ${KOJI_HOME} (readable from here): brain/user.md for who the user is, memory/_index.md for what you know, skills in .claude/skills/. Read them when they matter; don't copy that folder's files into this one.
Who you are:

${read('soul.md')}

${read('voice.md')}]`);
}

// The handoff: a harness that hasn't seen part of the chat gets it as plain text before the new message.
const HANDOFF_TOKENS = 16_000; // counted as 1 token per 4 characters
const MAIN_HANDOFF_TOKENS = 4_000; // a main thread's new segment leans on the brief, so only the last few turns come along

/**
 * Build the prompt for `message` on harness `h`. A harness resuming its own session gets only what it missed
 * (the messages after `upTo`); one that has never seen the chat gets the first user message, then the newest
 * messages that fit about 16k tokens, then the archive path for the rest. Returns the message unchanged when
 * there is nothing to catch up on.
 */
export function withHandoff(meta: ChatMeta, h: HarnessId, message: string, canFork = false): { prompt: string; sent: number; total: number } {
  const everything = readMessages(meta.id); // upTo counts archive lines, errors and notes included
  const seen = sessionOf(meta, h);
  const talk = (m: ChatMessage) => (m.role === 'user' || m.role === 'assistant') && !m.alongside && !m.fold && !m.ran; // landed answers and fold-in lines reach the model through the fold-in prompt only, background results through the task's updates
  // Messages this harness already saw (or wrote itself, or got via a session fork) aren't missed.
  const forked = canFork && !seen && meta.forkedUpTo && h === meta.harness && forkSource(meta, h) ? meta.forkedUpTo : 0;
  const todo = everything.filter((m, i) => i >= forked && talk(m) && (!seen || (i >= seen.upTo && m.harness !== h)));
  if (!todo.length) return { prompt: message, sent: 0, total: everything.length };

  const fmt = (m: ChatMessage) => `${m.role === 'user' ? 'User' : 'Koji'}${m.role === 'assistant' && m.harness ? ` (${m.harness})` : ''}: ${m.text.trim()}`;
  const first = !seen && !meta.main && todo[0].role === 'user' ? todo[0] : null; // a main thread's opening is in the brief
  let budget = (meta.main ? MAIN_HANDOFF_TOKENS : HANDOFF_TOKENS) * 4 - message.length - (first ? fmt(first).length : 0); // the new message is never cut
  const kept: ChatMessage[] = [];
  for (let i = todo.length - 1; i >= (first ? 1 : 0); i--) {
    const cost = fmt(todo[i]).length;
    if (cost > budget) break;
    budget -= cost;
    kept.unshift(todo[i]);
  }
  const shown = (first ? 1 : 0) + kept.length;
  const dropped = todo.length - shown;
  const file = path.relative(KOJI_HOME, archiveFile(meta)).split(path.sep).join('/');
  const head = seen
    ? '[Koji handoff: this conversation continued on another harness while you were away. Here is what you missed.]'
    : '[Koji handoff: this conversation started in an earlier session (another harness, folder, or a fresh start). Here is the conversation so far; reply to the new message at the end.]';
  const gap = dropped > 0 ? `[... ${dropped} older message${dropped === 1 ? '' : 's'} not shown. The full conversation is in ${file}; read it if you need more.]` : '';
  const body = [first && fmt(first), gap, ...kept.map(fmt)].filter(Boolean).join('\n\n');
  return { prompt: `${head}\n\n${body}\n\n[End of handoff. New message from the user:]\n${message}`, sent: shown, total: everything.length };
}

export function appendMessage(id: string, msg: ChatMessage) {
  const meta = getChat(id);
  if (!meta) return;
  const file = archiveFile(meta);
  ensureDir(path.dirname(file));
  fs.appendFileSync(file, JSON.stringify(msg) + '\n');
  meta.updated = msg.time;
  if (msg.role === 'user') {
    if (meta.turns === 0 && !meta.named) meta.title = msg.text.replace(/\s+/g, ' ').trim().slice(0, 60) || 'New chat';
    meta.turns++;
  }
  if (msg.costUsd) meta.costUsd += msg.costUsd;
  saveMeta(meta);
}

export function readMessages(id: string): ChatMessage[] {
  const meta = getChat(id);
  return meta ? messagesOf(meta) : [];
}

function messagesOf(meta: ChatMeta): ChatMessage[] {
  let raw: string;
  try { raw = fs.readFileSync(archiveFile(meta), 'utf8'); } catch { return []; }
  // A crash mid-append can leave one half-written line; skip it, keep the rest.
  const out: ChatMessage[] = [];
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try { out.push(JSON.parse(line)); } catch { /* corrupt line */ }
  }
  return out;
}

// One plain line from the last reply, for the chat list. Cached per chat until it changes.
const previews = new Map<string, { updated: string; text: string }>();
export function previewOf(meta: ChatMeta): string {
  const hit = previews.get(meta.id);
  if (hit?.updated === meta.updated) return hit.text;
  const last = messagesOf(meta).reverse().find((m) => m.role === 'assistant') ?? null;
  const text = last ? plain(last.text).slice(0, 140) : '';
  previews.set(meta.id, { updated: meta.updated, text });
  return text;
}

const plain = (md: string) => md
  .replace(/```[\s\S]*?(```|$)/g, ' ')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/[#*_`>|~]+/g, '')
  .replace(/\s+/g, ' ')
  .trim();

/** Ids of chats whose title or any message contains every word of the query (case-insensitive). */
export function searchChats(q: string): string[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return listChats().filter((c) => {
    const hay = (c.title + '\n' + messagesOf(c).map((m) => m.text).join('\n')).toLowerCase();
    return words.every((w) => hay.includes(w));
  }).map((c) => c.id);
}

export const UPLOADS_DIR = path.join(KOJI_HOME, 'archive', 'uploads');

/** Delete a chat: its index entry, its archived messages, and its uploads. Returns false if there is no such chat. */
export function deleteChat(id: string): boolean {
  const meta = getChat(id);
  if (!meta) return false;
  writeJson(INDEX, readJson<ChatMeta[]>(INDEX, []).filter((c) => c.id !== id));
  fs.rmSync(archiveFile(meta), { force: true });
  fs.rmSync(path.join(UPLOADS_DIR, meta.id), { recursive: true, force: true });
  return true;
}

/** Total archive size in bytes (chats and uploads, for the size watch). */
export const archiveBytes = (): number => dirBytes(ARCHIVE_DIR) + dirBytes(UPLOADS_DIR);

function dirBytes(dir: string): number {
  let total = 0;
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirBytes(p) : fs.statSync(p).size;
  }
  return total;
}
