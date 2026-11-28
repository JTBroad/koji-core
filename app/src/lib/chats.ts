import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import type { HarnessId } from './harnesses';
import { named } from './identity';
import { canonicalModel } from './models';
import { listProjects } from './projects';
export type { HarnessId };

// Chats: a small index (state/chats.json) plus Koji's own archive of every message,
// archive/chats/<YYYY-MM>/<id>.jsonl, the same plain format for every harness.

export interface ChatMeta {
  id: string; // also the harness session id (a UUID), so later messages continue the same conversation
  title: string;
  named?: boolean; // the user renamed it: the first message no longer sets the title
  archived?: boolean; // hidden from the chat list until "Archived" is shown; nothing is deleted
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
  sideOf?: string; // a side chat: its first turn forks this chat's session, so it knows the context but the main chat never sees it
  fresh?: string; // after a move: the session id for the next run in the new folder (the chat id is taken by the old folder's session)
  pendingMove?: boolean; // a move happened during a run: that run's end must not mark the new folder's session as seen
  harnessSession?: string; // legacy: Codex's own session id, from before `sessions`
  // One session per harness that has run this chat, so switching back resumes natively.
  // upTo = how many archive messages that harness had seen when its last turn ended.
  // total = the running cost the harness reported at the end of that session's last turn (Claude only, see priorTotal).
  sessions?: Partial<Record<HarnessId, { id: string; upTo: number; total?: number }>>;
}

export interface ChatMessage {
  time: string;
  role: 'user' | 'assistant' | 'error' | 'note'; // note: Koji's own marker (e.g. "switched to Codex"), never sent to a harness
  text: string;
  harness?: HarnessId;
  model?: string;
  effort?: string | null;
  costUsd?: number | null;
  ctx?: number; // tokens the model read for this reply (Claude only): what a cold prompt cache re-reads
  limitResetAt?: string | null; // on an error line: the harness hit its usage limit; when it resets, if known
  limited?: boolean; // on an error line: this was a usage-limit stop
  restart?: boolean; // on a note: sessions were dropped here (a move or a fresh start), so the model's context starts over
  steps?: string[]; // on a reply: its last 40 tool steps (trimmed), shown folded above the answer
  stepCount?: number; // on a reply: how many steps it took in all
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

/** The session a side chat's first turn forks from, or undefined when it's not a side chat (or the main chat has no session on this harness). */
export function forkSource(meta: ChatMeta, h: HarnessId): string | undefined {
  const main = meta.sideOf ? getChat(meta.sideOf) : null;
  return main ? sessionOf(main, h)?.id : undefined;
}

/** This harness's session on the chat, or null if it hasn't seen the chat yet. Older chats only had their first harness. */
export function sessionOf(meta: ChatMeta, h: HarnessId): { id: string; upTo: number; total?: number } | null {
  const s = meta.sessions?.[h];
  if (s) return s;
  return !meta.sessions && h === meta.harness && meta.turns > 0 ? { id: meta.harnessSession ?? meta.id, upTo: Infinity } : null;
}

/** The session id a harness uses the first time it runs this chat (in its current folder). */
export const sessionIdFor = (meta: ChatMeta): string => meta.fresh ?? meta.id;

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
  const from = s ? meta : meta.sideOf ? getChat(meta.sideOf) : null;
  const ses = s ?? (from ? sessionOf(from, h) : null);
  if (!from || !ses) return 0;
  if (typeof ses.total === 'number') return ses.total;
  const last = readMessages(from.id).filter((m) => m.role === 'assistant' && m.harness === h && typeof m.costUsd === 'number').pop();
  return last?.costUsd ?? 0;
}

/** Record that harness `h` has seen the chat up to now. `sessionId` is only given when the harness picks its own (Codex). */
export function markSeen(id: string, h: HarnessId, sessionId?: string, total?: number) {
  const meta = getChat(id);
  if (!meta) return;
  if (meta.pendingMove) return; // the run that just ended was in the old folder: the new folder's session starts clean
  const had = sessionOf(meta, h);
  const sessions = { ...meta.sessions };
  const keep = total ?? had?.total;
  sessions[h] = { id: sessionId ?? had?.id ?? sessionIdFor(meta), upTo: readMessages(id).length, ...(typeof keep === 'number' ? { total: keep } : {}) };
  saveMeta({ ...meta, sessions });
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
export function freshStart(id: string): ChatMeta | null {
  const meta = getChat(id);
  if (!meta) return null;
  const { sessions: _s, harnessSession: _h, ...rest } = meta;
  saveMeta({ ...rest, sessions: {}, fresh: crypto.randomUUID() });
  appendMessage(id, { time: new Date().toISOString(), role: 'note', restart: true, text: 'Fresh start. The next message begins a new session with a short catch-up instead of re-reading the whole chat.' });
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

/**
 * Build the prompt for `message` on harness `h`. A harness resuming its own session gets only what it missed
 * (the messages after `upTo`); one that has never seen the chat gets the first user message, then the newest
 * messages that fit about 16k tokens, then the archive path for the rest. Returns the message unchanged when
 * there is nothing to catch up on.
 */
export function withHandoff(meta: ChatMeta, h: HarnessId, message: string): { prompt: string; sent: number; total: number } {
  const everything = readMessages(meta.id); // upTo counts archive lines, errors and notes included
  const seen = sessionOf(meta, h);
  const talk = (m: ChatMessage) => m.role === 'user' || m.role === 'assistant';
  // Messages this harness already saw (or wrote itself) aren't missed.
  const todo = everything.filter((m, i) => talk(m) && (!seen || (i >= seen.upTo && m.harness !== h)));
  if (!todo.length) return { prompt: message, sent: 0, total: everything.length };

  const fmt = (m: ChatMessage) => `${m.role === 'user' ? 'User' : 'Koji'}${m.role === 'assistant' && m.harness ? ` (${m.harness})` : ''}: ${m.text.trim()}`;
  const first = !seen && todo[0].role === 'user' ? todo[0] : null;
  let budget = HANDOFF_TOKENS * 4 - message.length - (first ? fmt(first).length : 0); // the new message is never cut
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
