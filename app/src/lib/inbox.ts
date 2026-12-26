import { named } from './identity';
import { frontmatter } from './frontmatter';
import fs from 'node:fs';
import path from 'node:path';
import { INBOX_DIR, ensureDir } from './paths';
import { parseRepeat, nextRemind, monthDay, local, REPEATS } from './repeat';
import { getChat, appendMessage, dropTask } from './chats';

// inbox/*.md: one file per item, a little frontmatter plus a markdown body with an
// "## Updates" list. Same format Koji uses (see .claude/skills/inbox/SKILL.md).

export type Who = 'user' | 'koji';

export interface InboxItem {
  slug: string;
  title: string;
  for: Who;
  status: 'open' | 'done' | 'later'; // later = parked until `until:`; nothing acts on it before that
  created: string;
  from?: string; // who filed it, e.g. "heartbeat"
  extra?: Record<string, string>; // any other frontmatter keys, kept as-is
  body: string; // markdown before "## Updates"
  updates: string[]; // "- 2026-10-02: ..." lines, without the leading "- "
}

/** Made from a normal chat (lib/marks.ts): it only says when or why the chat comes back. Nothing is said in the file, so no scan or cycle acts on it. */
export const isMark = (i: InboxItem): boolean => i.from === 'thread' && i.for === 'user';

function parseValue(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) {
    try {
      return JSON.parse(v.match(/^"(?:[^"\\]|\\.)*"/)![0]);
    } catch {
      /* fall through */
    }
  }
  if (v.startsWith("'")) return v.slice(1, v.indexOf("'", 1) > 0 ? v.indexOf("'", 1) : undefined);
  return v.replace(/\s+#.*$/, ''); // strip a trailing YAML comment
}

function parse(slug: string, text: string): InboxItem {
  const { fm, body: rest } = frontmatter(text, parseValue);
  const [body, upd = ''] = rest.split(/^##\s+Updates\s*$/m);
  return {
    slug,
    title: fm.title || slug,
    for: fm.for === 'koji' ? 'koji' : 'user',
    status: fm.status === 'done' ? 'done' : fm.status === 'later' ? 'later' : 'open',
    created: fm.created ?? '',
    from: fm.from || undefined,
    extra: Object.fromEntries(Object.entries(fm).filter(([k]) => !['title', 'for', 'status', 'created', 'from'].includes(k))),
    body: body.trim(),
    updates: parseUpdates(upd),
  };
}

// An update starts with "- YYYY-MM-DD". Other lines (sub-bullets, wrapped text) belong to the update above,
// kept verbatim so saving the file writes them back unchanged.
function parseUpdates(upd: string): string[] {
  const out: string[] = [];
  for (const raw of upd.split(/\r?\n/)) {
    const l = raw.trimEnd();
    if (!l.trim()) continue;
    if (/^-\s+\d{4}-\d{2}-\d{2}/.test(l) || (!out.length && /^\s*-\s+/.test(l))) out.push(l.replace(/^\s*-\s+/, '').trim());
    else if (out.length) out[out.length - 1] += '\n' + l;
  }
  return out;
}

function serialize(i: InboxItem): string {
  return [
    '---',
    `title: ${JSON.stringify(i.title)}`,
    `for: ${i.for}`,
    `status: ${i.status}`,
    `created: ${i.created}`,
    ...(i.from ? [`from: ${i.from}`] : []),
    ...Object.entries(i.extra ?? {}).map(([k, v]) => `${k}: ${/[:#'"]/.test(v) ? JSON.stringify(v) : v}`),
    '---',
    '',
    i.body.trim(),
    '',
    '## Updates',
    ...i.updates.map((u) => `- ${u}`),
    '',
  ].join('\n');
}

const file = (slug: string) => path.join(INBOX_DIR, `${slug}.md`);
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time

export function listInbox(): InboxItem[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(INBOX_DIR).filter((f) => f.endsWith('.md'));
  } catch {
    return [];
  }
  return files.map((f) => parse(f.replace(/\.md$/, ''), fs.readFileSync(path.join(INBOX_DIR, f), 'utf8')));
}

export function getItem(slug: string): InboxItem | null {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  try {
    return parse(slug, fs.readFileSync(file(slug), 'utf8'));
  } catch {
    return null;
  }
}

function save(i: InboxItem): string {
  ensureDir(INBOX_DIR);
  // temp file then rename, so a reader never sees a half-written item (v1 lesson: two writers, one file)
  const tmp = file(i.slug) + '.tmp';
  fs.writeFileSync(tmp, serialize(i));
  fs.renameSync(tmp, file(i.slug));
  return path.relative(path.dirname(INBOX_DIR), file(i.slug)).split(path.sep).join('/');
}

function slugify(title: string): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
      .replace(/-+$/, '') || 'item';
  let slug = base;
  for (let n = 2; fs.existsSync(file(slug)); n++) slug = `${base}-${n}`;
  return slug;
}

/** One update line of the app's own on an item. Returns the repo-relative path. */
export function addLine(item: InboxItem, by: 'user' | 'koji', text: string): string {
  item.updates.push(`${today()} (${by}): ${text}`);
  return save(item);
}

/** Each change returns the item and the repo-relative path that changed. */
export function createItem(
  title: string,
  forWho: Who,
  body: string,
  opts: { from?: string; extra?: Record<string, string>; by?: 'user' | 'koji'; note?: string; status?: 'open' | 'later' } = {},
) {
  const item: InboxItem = {
    slug: slugify(title),
    title: title.trim(),
    for: forWho,
    status: opts.status ?? 'open',
    created: today(),
    from: opts.from,
    extra: opts.extra,
    body: body.trim(),
    updates: [`${today()} (${opts.by ?? 'user'}): ${opts.note ?? 'created in the app.'}`],
  };
  return { item, path: save(item) };
}

/** Koji asked again in the same reply: the mark carries the newer question. */
export function editMark(i: InboxItem, title: string, body: string, extra: Record<string, string>): string {
  Object.assign(i, { title, body, extra });
  return save(i);
}

// ---- Later: a parked item comes back at `until:` ----

/** 9:00 in `days` days. Tomorrow = 1; a parked item with no return date gets LATER_DAYS. */
export function morningIn(days: number, now = Date.now()): string {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  d.setHours(9, 0, 0, 0);
  return local(d);
}
const LATER_DAYS = 30;

/** An `until:` value in ms; a date alone means 9:00 that day. NaN when missing or unusable. */
export function untilTime(v = ''): number {
  const s = v.trim();
  return new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T09:00` : s || NaN).getTime();
}

/** Why a return time picked in the app can't be used, or null. */
export function untilProblem(v: string, now = Date.now()): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) || Number.isNaN(untilTime(v))) return 'That time is not valid.';
  return untilTime(v) <= now ? 'That time has already passed.' : null;
}

/** Parked by a model or a hand edit without a usable `until:`: it gets one, so nothing stays parked forever by accident. */
export function giveReturnDate(i: InboxItem, now = Date.now()): string {
  const until = morningIn(LATER_DAYS, now);
  i.extra = { ...i.extra, until };
  i.updates.push(`${today()} (koji): no return date was set, so it comes back ${until.replace('T', ' ')}.`);
  return save(i);
}

/** A parked item's time has come: open again. */
export function wakeItem(i: InboxItem): string {
  const { until: _u, ...extra } = i.extra ?? {};
  i.extra = extra;
  i.status = 'open';
  i.updates.push(`${today()} (koji): back from Later.`);
  return save(i);
}

// ---- Repeats: one file for good. Finishing a round moves `remind:` to the next one. ----

const isAhead = (i: InboxItem, now: number) => new Date(i.extra?.remind ?? '').getTime() > now;

/** Move `remind:` one period on (past `now`). Returns the new time, or null when the item doesn't repeat. */
function moveOn(i: InboxItem, now: number): string | null {
  const repeat = parseRepeat(i.extra?.repeat);
  const remind = i.extra?.remind ?? '';
  const anchor = Number(i.extra?.monthday) || undefined;
  const next = repeat && nextRemind(remind, repeat, new Date(now), anchor);
  if (!next) return null;
  const { monthday: _m, ...extra } = i.extra!;
  const day = monthDay(new Date(remind), anchor);
  i.extra = { ...extra, remind: next, ...(repeat === 'month' && day > 28 ? { monthday: String(day) } : {}) };
  return next;
}

/**
 * End this round of a repeating item: open again, `remind:` on the next round, back with whoever owns it. Changes the item
 * in memory; the caller saves. Returns the next time, or null when it doesn't repeat (then done just means done).
 * When Koji has the round and the time is already ahead, it moved when the round was handed over or started, so it stays.
 * Items with `next:` are from before 2026-12-22, when each round got its own file: theirs already exists.
 */
function finishRound(i: InboxItem, now: number): string | null {
  if (!parseRepeat(i.extra?.repeat) || i.extra?.next) return null;
  const moved = isAhead(i, now) && (i.for === 'koji' || i.extra?.owner);
  const next = moved ? i.extra!.remind : moveOn(i, now);
  if (!next) return null;
  const { owner, until: _u, ...extra } = i.extra!;
  if (owner) i.for = owner === 'koji' ? 'koji' : 'user';
  i.extra = extra;
  i.status = 'open';
  return next;
}
const ROUND_DONE = 'this round is done';
const roundLine = (next: string) => `${today()} (koji): ${ROUND_DONE}; next one ${next.replace('T', ' ')}.`;

/** Repeating items a model or hand edit marked done: end the round here, so the file rolls on. Returns the paths changed. */
export function sweepRepeats(now = Date.now()): string[] {
  const paths: string[] = [];
  for (const i of listInbox()) {
    if (i.status !== 'done' || i.extra?.delete === 'yes') continue;
    const next = finishRound(i, now);
    if (!next) continue;
    i.updates.push(roundLine(next));
    paths.push(save(i));
  }
  return paths;
}

/** The user's repeating item that Koji had for one round (`owner: user`) goes back to the user when the next round starts. */
export function startRounds(now = Date.now()): string[] {
  const paths: string[] = [];
  for (const i of listInbox()) {
    if (i.status !== 'open' || !i.extra?.owner || !i.extra.remind || isAhead(i, now)) continue;
    const { owner, ...extra } = i.extra;
    i.for = owner === 'koji' ? 'koji' : 'user';
    i.extra = extra;
    i.updates.push(`${today()} (koji): a new round starts.`);
    paths.push(save(i));
  }
  return paths;
}

/** A scheduled run started on a repeating item: its time moves on, the item stays open. */
export function moveSchedule(slug: string, now = Date.now()): string | null {
  const i = getItem(slug);
  const was = i?.extra?.remind ?? '';
  const next = i && moveOn(i, now);
  if (!next) return null;
  i.updates.push(`${today()} (koji): started on schedule (${was.replace('T', ' ')}); next run ${next.replace('T', ' ')}.`);
  return save(i);
}

/**
 * Stop a repeat for good. Between rounds there is nothing left to do, so the item is done. A round that is waiting
 * (or parked, or with Koji) stays, as a one-time item.
 */
export function stopRepeat(slug: string, now = Date.now()) {
  const item = getItem(slug);
  if (!item) return null;
  if (!item.extra?.repeat) return { item, path: null };
  const ahead = isAhead(item, now);
  const { repeat: _r, monthday: _m, owner, ...extra } = item.extra;
  item.extra = extra;
  if (ahead && owner) delete item.extra.remind; // Koji has this round; the time was the next one's
  else if (ahead && item.status === 'open') item.status = 'done';
  item.updates.push(`${today()} (koji): stopped repeating, from the app${item.status === 'done' ? '; marked done.' : '. This one is the last.'}`);
  return { item, path: save(item) };
}

/** Items a chat run created (slugs not in `before`, first update by Koji) get `chat: <id>`, so their result can come back. Returns paths changed. */
export function stampChat(before: Set<string>, chatId: string): string[] {
  const paths: string[] = [];
  for (const i of listInbox()) {
    if (before.has(i.slug) || i.extra?.chat || isMark(i) || !/^\d{4}-\d{2}-\d{2} \(koji\)/.test(i.updates[0] ?? '')) continue;
    i.extra = { ...i.extra, chat: chatId };
    paths.push(save(i));
  }
  return paths;
}

/**
 * A done item with `chat:` and no `reported:` posts one note into that chat (title, its last Koji update, the path), then
 * gets `reported: yes`. A chat that no longer exists is marked reported and dropped. At most 5 per call.
 * Returns the repo-relative paths changed and the chats that got a note.
 */
export function sweepChatReports(): { paths: string[]; chats: string[] } {
  const out = { paths: [] as string[], chats: [] as string[] };
  for (const i of listInbox()) {
    if (out.paths.length >= 5) break;
    if (i.status !== 'done' || !i.extra?.chat || i.extra.reported) continue;
    const chatId = i.extra.chat;
    if (getChat(chatId)) {
      const last = [...i.updates].reverse().find((u) => u.includes('(koji)'))?.replace(/^\S+ \(koji\):\s*/, '').replace(/\s+/g, ' ');
      const text = `Done: ${i.title}${last ? `. ${last}` : ''}`;
      appendMessage(chatId, { time: new Date().toISOString(), role: 'note', text: `${text.length > 260 ? text.slice(0, 259) + '…' : text} (inbox/${i.slug}.md)` });
      out.chats.push(chatId);
    }
    i.extra = { ...i.extra, reported: 'yes' };
    out.paths.push(save(i));
  }
  return out;
}

export function changeItem(slug: string, change: { update?: string; for?: Who; status?: 'open' | 'done' | 'later'; until?: string }, now = Date.now()) {
  const item = getItem(slug);
  if (!item) return null;
  const notes: string[] = [];
  if (change.update?.trim()) notes.push(change.update.trim().replace(/\s*\r?\n\s*/g, ' '));
  if (change.for && change.for !== item.for) {
    const was = item.for;
    item.for = change.for;
    notes.push(change.for === 'koji' ? named('handed to Koji.') : 'handed back to the user.');
    if (change.for === 'koji' && item.extra?.remind) {
      const past = !isAhead(item, now);
      if (parseRepeat(item.extra.repeat) && !item.extra.owner && (past || /^picked /.test(change.update ?? ''))) {
        // Answering a repeating item hands over this round only: `owner:` gets it back, and the time is already the next round's.
        if (moveOn(item, now)) item.extra = { ...item.extra, owner: was };
      } else if (past) {
        // A past `remind:` on a task for Koji means "run it now" (dueScheduled), so handing it over would start a second run.
        const { remind: _r, ...rest } = item.extra;
        item.extra = rest;
        notes.push('reminder cleared.');
      }
    }
  }
  let next: string | null = null;
  // A second Done on the same round (a stale page, a second device) must not skip the next one.
  const again = change.status === 'done' && isAhead(item, now) && (item.updates.at(-1) ?? '').startsWith(`${today()} (koji): ${ROUND_DONE}`);
  if (change.status === 'later') {
    const until = change.until || (item.status === 'later' && item.extra?.until) || morningIn(LATER_DAYS, now);
    if (item.status !== 'later' || until !== item.extra?.until) {
      item.status = 'later';
      item.extra = { ...item.extra, until };
      notes.push(`moved to Later, back ${until.replace('T', ' ')}.`);
    }
  } else if (change.status && change.status !== item.status && !again) {
    const was = item.status;
    if (item.extra?.until) { const { until: _u, ...rest } = item.extra; item.extra = rest; }
    next = change.status === 'done' ? finishRound(item, now) : null;
    if (!next) item.status = change.status;
    notes.push(change.status === 'done' ? 'marked done.' : was === 'later' ? 'back from Later.' : 'reopened.');
  }
  if (!notes.length) return { item, path: null, next: null };
  item.updates.push(`${today()} (user): ${notes.join(' · ')}`);
  // Its own (koji) line, last: the item is open again, and a (user) line at the end would start an inbox scan for nothing.
  if (next) item.updates.push(roundLine(next));
  return { item, path: save(item), next };
}

/** The harness/model/effort a beat uses for this item: its own `harness:`/`model:`/`effort:` keys over the defaults. */
export function itemRunner<T extends { harness: string; model: string; effort: any }>(item: InboxItem, def: T): Pick<T, 'harness' | 'model' | 'effort'> {
  const x = item.extra ?? {};
  if (!x.model) return { harness: def.harness, model: def.model, effort: def.effort };
  return { harness: x.harness || def.harness, model: x.model, effort: x.effort || null } as any;
}

/** Set or clear (empty value) the item's runner keys. Returns the repo-relative path, or null if nothing changed. */
export function setRunner(slug: string, r: { harness?: string; model?: string; effort?: string }) {
  const item = getItem(slug);
  if (!item) return null;
  const extra = { ...(item.extra ?? {}) };
  const before = JSON.stringify([extra.harness, extra.model, extra.effort]);
  for (const k of ['harness', 'model', 'effort'] as const) {
    const v = (r[k] ?? '').trim();
    if (v) extra[k] = v; else delete extra[k];
  }
  if (JSON.stringify([extra.harness, extra.model, extra.effort]) === before) return { item, path: null };
  item.extra = extra;
  const label = (m: string) => m.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, (_, f, a, b) => `${f[0].toUpperCase()}${f.slice(1)} ${a}.${b}`);
  item.updates.push(`${today()} (user): ${extra.model ? `Run now uses ${label(extra.model)}${extra.effort ? ` (${extra.effort})` : ''} on ${extra.harness}.` : 'Run now uses the default model again.'}`);
  return { item, path: save(item) };
}

/** Repeats a task for Koji may use: each one starts a model run, so no every-minute schedule. */
export const KOJI_REPEATS = REPEATS.filter((r) => r !== 'min');

/** Why a schedule can't be used, or null. Shared by the item page and the new-item form. */
export function scheduleProblem(who: Who, remind: string, repeat: string): string | null {
  if (remind && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(remind) || Number.isNaN(new Date(remind).getTime()))) return 'That time is not valid.';
  const allowed = who === 'koji' ? KOJI_REPEATS : REPEATS;
  if (remind && repeat && !allowed.includes(repeat as any)) return `Repeat must be one of ${allowed.join(', ')}.`;
  return null;
}

/**
 * Set or clear (empty) an item's `remind:` (local YYYY-MM-DDTHH:MM) and `repeat:`. For the user it's a phone reminder;
 * for Koji it's when the app starts a run on the item (lib/reminders.ts). Returns the path, null if not found,
 * or an error string for a bad value.
 */
export function setSchedule(slug: string, s: { remind?: string; repeat?: string }, by: 'user' | 'koji' = 'user', note?: string) {
  const item = getItem(slug);
  if (!item) return null;
  const remind = (s.remind ?? '').trim();
  const repeat = remind ? (s.repeat ?? '').trim() : '';
  const problem = scheduleProblem(item.for, remind, repeat);
  if (problem) return problem;
  const { monthday: _m, ...extra } = item.extra ?? {}; // a new time picks its own day of the month
  if (extra.remind === (remind || undefined) && extra.repeat === (repeat || undefined)) return { item, path: null };
  if (remind) extra.remind = remind; else delete extra.remind;
  if (repeat) extra.repeat = repeat; else delete extra.repeat;
  item.extra = extra;
  const when = remind.replace('T', ' ');
  item.updates.push(`${today()} (${by}): ${note ?? (!remind ? 'schedule cleared.' : `${item.for === 'koji' ? 'runs' : 'reminds'} at ${when}${repeat ? `, repeats every ${repeat}` : ''}.`)}`);
  return { item, path: save(item) };
}

/** Remove an item's file. Git keeps the history. Returns the repo-relative path, or null if not found. */
export function deleteItem(slug: string): string | null {
  if (!getItem(slug)) return null;
  fs.unlinkSync(file(slug));
  dropTask(slug);
  return path.relative(path.dirname(INBOX_DIR), file(slug)).split(path.sep).join('/');
}

/** Items marked `delete: yes` (the user asked, or a cycle's cleanup). The app removes them; a model never deletes files. */
export function markedForDelete(): InboxItem[] {
  return listInbox().filter((i) => i.extra?.delete === 'yes');
}
