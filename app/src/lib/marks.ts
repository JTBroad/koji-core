import { chatPath, getChat, linkTask } from './chats';
import { changeItem, createItem, deleteItem, editMark, getItem, isMark, untilTime, type InboxItem } from './inbox';

// A mark is the small inbox item behind a normal chat that comes back later, or that Koji can't go on with
// (projects/koji-app/plans/10-one-list.md, step 6). `from: thread`, and the chat has `task: <slug>`. It only says when or
// why: what's said stays in the chat, never in the file, and the file is deleted once it has done its job.

const when = (at: string) => at.replace('T', ' ');
/** Its time, while that is still ahead: the return from Later, or the reminder. */
export function aheadOf(i: InboxItem, now = Date.now()): string | null {
  if (i.status === 'done') return null;
  const at = (i.status === 'later' ? i.extra?.until : i.extra?.remind) ?? '';
  return i.status === 'later' || untilTime(at) > now ? at : null; // a parked one with no usable time gets one within a minute
}

const body = (first: string, chatId: string) => `${first}\n\nThe conversation: \`${chatPath(chatId)}\` (only on the computer that runs the app).`;

/** Later or a reminder on a normal chat. Returns the item and the paths to commit, or why it can't. */
export function markChat(chatId: string, t: { until?: string; remind?: string; repeat?: string }): { slug: string; paths: string[] } | { error: string } {
  const chat = getChat(chatId);
  if (!chat) return { error: 'Chat not found.' };
  if (chat.main) return { error: 'A main thread stays in the list: it is its project’s home.' };
  if (chat.sideOf) return { error: 'A side question lives in its main chat. Put that one away instead.' };
  if (!chat.turns) return { error: 'This chat has not started yet.' };
  const paths: string[] = [];
  const had = chat.task ? getItem(chat.task) : null;
  if (had && !(isMark(had) && had.status === 'done')) return { error: 'This chat already has a task. Set its time there.' };
  if (had) paths.push(deleteItem(had.slug)!);
  const extra = { ...(chat.project ? { project: chat.project } : {}), ...(t.until ? { until: t.until } : { remind: t.remind!, ...(t.repeat ? { repeat: t.repeat } : {}) }) };
  const { item, path } = createItem(chat.title, 'user', body('Pick this chat back up.', chatId), {
    from: 'thread', by: 'koji', extra, status: t.until ? 'later' : 'open',
    note: t.until ? `put away from the chat, back ${when(t.until)}.` : `reminder set in the chat for ${when(t.remind!)}${t.repeat ? `, repeats every ${t.repeat}` : ''}.`,
  });
  linkTask(chatId, item.slug);
  return { slug: item.slug, paths: [...new Set([...paths, path])] };
}

/** Koji can't go on in this chat without the user (app/new-chat.mjs --needs): the question goes under Needs you. */
export function flagChat(chatId: string, q: { question: string; choices?: string; pick?: string }): { slug: string } | { error: string } {
  const chat = getChat(chatId);
  if (!chat) return { error: `No chat ${chatId}.` };
  if (chat.sideOf || chat.alongsideOf) return { error: 'A side chat is not in the list. Ask in your reply.' };
  const text = q.question.replace(/\s+/g, ' ').trim();
  if (!text) return { error: '--needs needs the question.' };
  if (text.length > 160) return { error: 'Keep the question under 160 characters. The details belong in your reply.' };
  const labels = (q.choices ?? '').split('|').map((c) => c.trim()).filter(Boolean), pick = q.pick?.trim();
  if (labels.length > 3 || labels.some((l) => l.length > 40 || /[#:]/.test(l))) return { error: '--choices: up to 3 labels split by |, each under 40 characters, without # or :' };
  if (pick && !labels.includes(pick)) return { error: '--pick must match one of the choices.' };
  const had = chat.task ? getItem(chat.task) : null;
  if (had && !isMark(had)) return { error: `This chat is the thread of inbox/${had.slug}.md. Put the question there (for: user, choices: and pick:).` };
  const ahead = had && aheadOf(had);
  if (ahead) return { error: `This chat already comes back to the user at ${when(ahead)}, and that stays. Ask in your reply.` };
  const extra = { ...(chat.project ? { project: chat.project } : {}), ask: 'yes', ...(labels.length ? { choices: labels.join(' | ') } : {}), ...(pick ? { pick } : {}) };
  const about = body(`From the chat “${chat.title}”.`, chatId);
  if (had?.status === 'open') { editMark(had, text, about, extra); return { slug: had.slug }; } // asked again in one reply: the newer question
  if (had) deleteItem(had.slug);
  const { item } = createItem(text, 'user', about, { from: 'thread', by: 'koji', extra, note: 'asked in the chat; an answer there clears this.' });
  linkTask(chatId, item.slug);
  return { slug: item.slug };
}

/** Koji's question answered itself: take it back. False when there was none. */
export function unflagChat(chatId: string): boolean {
  const slug = getChat(chatId)?.task, item = slug ? getItem(slug) : null;
  if (!item || !isMark(item) || !item.extra?.ask) return false;
  return !!deleteItem(item.slug);
}

/**
 * The user writes in a marked chat. A time still ahead stays, so "Monday" means Monday even if you add something today.
 * Otherwise the mark has done its job: a repeat goes on to its next round, anything else is deleted and it's a plain chat again.
 * Null: not a mark, so it's a task's thread (lib/task-threads.ts). `note` goes in front of the message.
 */
export function replyInMark(slug: string, now = Date.now()): { path: string | null; note: string } | null {
  const item = getItem(slug);
  if (!item || !isMark(item)) return null;
  const ahead = aheadOf(item, now);
  if (ahead) return { path: null, note: `[Koji: this chat is set to come back to the user at ${when(ahead)} (inbox/${slug}.md, made by the app). Change that file only if they ask to move or drop it.]` };
  const res = item.status === 'open' ? changeItem(slug, { update: 'answered in the chat', status: 'done' }, now) : null;
  return { path: res?.next ? res.path : deleteItem(slug), note: '' };
}
