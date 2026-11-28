import { named } from './identity';
import { frontmatter } from './frontmatter';
import fs from 'node:fs';
import path from 'node:path';
import { INBOX_DIR, ensureDir } from './paths';
import { parseRepeat, nextRemind, REPEATS } from './repeat';
import { getChat, appendMessage } from './chats';

// inbox/*.md: one file per item, a little frontmatter plus a markdown body with an
// "## Updates" list. Same format Koji uses (see .claude/skills/inbox/SKILL.md).

export type Who = 'user' | 'koji';

export interface InboxItem {
  slug: string;
  title: string;
  for: Who;
  status: 'open' | 'done' | 'later'; // later = parked by the user; nothing acts on it until it is reopened
  created: string;
  from?: string; // who filed it, e.g. "heartbeat"
  extra?: Record<string, string>; // any other frontmatter keys, kept as-is
  body: string; // markdown before "## Updates"
  updates: string[]; // "- 2026-10-02: ..." lines, without the leading "- "
}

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

/** Each change returns the item and the repo-relative path that changed. */
export function createItem(
  title: string,
  forWho: Who,
  body: string,
  opts: { from?: string; extra?: Record<string, string>; by?: 'user' | 'koji'; note?: string } = {},
) {
  const item: InboxItem = {
    slug: slugify(title),
    title: title.trim(),
    for: forWho,
    status: 'open',
    created: today(),
    from: opts.from,
    extra: opts.extra,
    body: body.trim(),
    updates: [`${today()} (${opts.by ?? 'user'}): ${opts.note ?? 'created in the app.'}`],
  };
  return { item, path: save(item) };
}

/**
 * A done item with `repeat:` leaves the next one behind: same title and body, remind: moved forward. The done item
 * gets `next: <slug>` (in memory; the caller saves it), so the link is visible and a second one is never made.
 */
function spawnNext(item: InboxItem): { item: InboxItem; path: string } | null {
  const repeat = parseRepeat(item.extra?.repeat);
  if (!repeat || item.extra?.next) return null;
  const remind = nextRemind(item.extra?.remind ?? '', repeat);
  if (!remind) return null;
  const { next: _skip, ...extra } = item.extra ?? {};
  const made = createItem(item.title, item.for, item.body, {
    from: item.from,
    extra: { ...extra, remind },
    by: 'koji',
    note: `repeats ${repeat}; made when ${item.slug} was marked done.`,
  });
  item.extra = { ...item.extra, next: made.item.slug };
  return made;
}

/** Done items a model or hand edit closed without the app: make their next repeat. Returns the repo-relative paths changed. */
export function sweepRepeats(): string[] {
  const paths: string[] = [];
  for (const i of listInbox()) {
    if (i.status !== 'done' || !i.extra?.repeat || i.extra.next) continue;
    const made = spawnNext(i);
    if (!made) continue;
    i.updates.push(`${today()} (koji): marked done in the file; next one: ${made.item.slug}, reminds ${made.item.extra?.remind}.`);
    paths.push(save(i), made.path);
  }
  return paths;
}

/** Items a chat run created (slugs not in `before`, first update by Koji) get `chat: <id>`, so their result can come back. Returns paths changed. */
export function stampChat(before: Set<string>, chatId: string): string[] {
  const paths: string[] = [];
  for (const i of listInbox()) {
    if (before.has(i.slug) || i.extra?.chat || !/^\d{4}-\d{2}-\d{2} \(koji\)/.test(i.updates[0] ?? '')) continue;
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

export function changeItem(slug: string, change: { update?: string; for?: Who; status?: 'open' | 'done' | 'later' }) {
  const item = getItem(slug);
  if (!item) return null;
  const notes: string[] = [];
  if (change.update?.trim()) notes.push(change.update.trim().replace(/\s*\r?\n\s*/g, ' '));
  if (change.for && change.for !== item.for) {
    item.for = change.for;
    notes.push(change.for === 'koji' ? named('handed to Koji.') : 'handed back to the user.');
    // A past `remind:` on a task for Koji means "run it now" (dueScheduled), so handing it over would start a second run.
    const when = item.extra?.remind ? new Date(item.extra.remind).getTime() : NaN;
    if (change.for === 'koji' && when <= Date.now()) {
      const { remind: _r, ...rest } = item.extra!;
      item.extra = rest;
      notes.push('reminder cleared.');
    }
  }
  if (change.status && change.status !== item.status) {
    const was = item.status;
    item.status = change.status;
    notes.push(change.status === 'done' ? 'marked done.' : change.status === 'later' ? 'moved to Later.' : was === 'later' ? 'back from Later.' : 'reopened.');
  }
  if (!notes.length) return { item, path: null, next: null };
  // A repeating item just marked done leaves the next one behind.
  const next = change.status === 'done' ? spawnNext(item) : null;
  if (next) notes.push(`next one: ${next.item.slug}, reminds ${next.item.extra?.remind}.`);
  item.updates.push(`${today()} (user): ${notes.join(' · ')}`);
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
  const extra = { ...(item.extra ?? {}) };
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
  return path.relative(path.dirname(INBOX_DIR), file(slug)).split(path.sep).join('/');
}

/** Items marked `delete: yes` (the user asked, or a cycle's cleanup). The app removes them; a model never deletes files. */
export function markedForDelete(): InboxItem[] {
  return listInbox().filter((i) => i.extra?.delete === 'yes');
}
