import type { APIRoute } from 'astro';
import { listChats, createChat, checkFolder, setChatFolder, moveChat, suggestFolders, setChatDir, renameChat, setArchived, getChat, readMessages, switchChat, previewOf, searchChats, sideBlocker, createSideChat, detachSideChat, freshStart, type HarnessId } from '../../../lib/chats';
import { harnessList, unusable, ADAPTERS, HARNESS_IDS } from '../../../lib/harnesses';
import { engine } from '../../../lib/engine';
import { modelEffort, EFFORTS, getControl } from '../../../lib/control';
import { branchOf } from '../../../lib/git';
import { listQueue, enqueue, unqueue } from '../../../lib/queue';
import { limitedHarnesses } from '../../../lib/runs';
import { fallbackFor } from '../../../lib/fallback';

// Every harness for the UI, flagged when it's sitting on a usage limit.
function harnessesNow() {
  const limited = limitedHarnesses();
  return harnessList(getControl().harnesses).map((h) => ({ ...h, limited: limited.has(h.id) }));
}

// Start a chat turn now, or queue it if there's no room (or earlier messages are waiting).
function sendOrQueue(id: string, message: string) {
  if (engine.blockedFor('chat', id) || listQueue().some((q) => q.chatId === id)) {
    enqueue(id, message);
    engine.drainQueue(); // the oldest may be able to start right away
    engine.emit('change');
    return json({ ok: true, queued: true });
  }
  const err = engine.run('chat', 'manual', { chatId: id, message });
  return err ? json({ error: err }, 409) : json({ ok: true });
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export const GET: APIRoute = ({ url }) => {
  // ?q=words: just the ids of chats whose messages match, for the list's search box
  const q = url.searchParams.get('q');
  if (q !== null) return json({ ids: searchChats(q.slice(0, 200)) });
  const replying = engine.chatsReplying;
  const chats = listChats();
  return json({
    chats: chats.map((c) => ({ ...c, preview: previewOf(c), ...(c.folder ? { branch: branchOf(c.folder) } : {}) })),
    folderSuggestions: suggestFolders([...new Set(chats.map((c) => c.folder).filter((f): f is string => !!f))]),
    harnesses: harnessesNow(),
    modelEffort: modelEffort(),
    // solo: a non-chat job holding the repo; replying: chats working now; full: no room for another chat
    busy: { solo: engine.soloJob, replying, full: replying.length >= getControl().maxChats },
    queue: listQueue(),
  });
};

export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  if (b.action === 'create') {
    // No harness given (e.g. "Ask about this note"): the first one switched on and usable, like chat's picker.
    const harness = (b.harness ?? harnessesNow().find((h) => h.enabled && h.available && !h.limited)?.id) as HarnessId;
    if (!HARNESS_IDS.includes(harness)) return json({ error: 'Unknown harness.' }, 400);
    const why = unusable(harness, getControl().harnesses);
    if (why) return json({ error: why }, 400);
    const models = ADAPTERS[harness].models;
    const model = models.includes(b.model) ? b.model : models.find((m) => m.startsWith('claude-sonnet-')) ?? models[0];
    const effort = modelEffort()[model] === null ? null : EFFORTS.includes(b.effort) ? b.effort : modelEffort()[model];
    const f = String(b.folder ?? '').trim() ? checkFolder(String(b.folder)) : null;
    if (f && 'error' in f) return json({ error: f.error }, 400);
    return json({ ok: true, chat: createChat(harness, model, effort, f?.folder) });
  }
  if (b.action === 'side') {
    // A side question: a new chat whose first turn forks the main chat's session. The main chat's thread is untouched.
    const main = getChat(String(b.id ?? ''));
    if (!main) return json({ error: 'Chat not found.' }, 404);
    const why = sideBlocker(main, ADAPTERS[main.harness].caps.fork) ?? unusable(main.harness, getControl().harnesses);
    if (why) return json({ error: why }, 409);
    return json({ ok: true, chat: createSideChat(main) });
  }
  if (b.action === 'detach') {
    // "Open as its own chat": the side chat becomes a normal chat.
    const chat = detachSideChat(String(b.id ?? ''));
    return chat ? json({ ok: true, chat }) : json({ error: 'Chat not found.' }, 404);
  }
  if (b.action === 'folder') {
    // Point a chat at a workspace folder (empty = Koji's own folder). A started chat moves there.
    const id = String(b.id ?? '');
    if (!getChat(id)) return json({ error: 'Chat not found.' }, 404);
    const f = String(b.folder ?? '').trim() ? checkFolder(String(b.folder)) : null;
    if (f && 'error' in f) return json({ error: f.error }, 400);
    const had = getChat(id)!;
    if (!had.turns) return json({ ok: true, chat: setChatFolder(id, f?.folder ?? null) });
    // A chat that has started moves instead: its sessions restart in the new folder with a handoff. Only when idle.
    if ((had.folder ?? null) === (f?.folder ?? null)) return json({ ok: true, chat: had });
    if (engine.chatsReplying.includes(id) || listQueue().some((q) => q.chatId === id)) return json({ error: 'This chat is replying or has queued messages. Change its folder when it is idle.' }, 409);
    const chat = moveChat(id, f?.folder ?? null);
    engine.emit('change');
    return json({ ok: true, chat });
  }
  if (b.action === 'attach' || b.action === 'unattach') {
    // Extra folders the chat can read and edit, next to its main one. Any time; the next message gets them.
    const id = String(b.id ?? '');
    if (!getChat(id)) return json({ error: 'Chat not found.' }, 404);
    let dir = String(b.dir ?? '').trim();
    if (b.action === 'attach') {
      const f = checkFolder(dir);
      if ('error' in f) return json({ error: f.error }, 400);
      dir = f.folder;
    }
    return json({ ok: true, chat: setChatDir(id, dir, b.action === 'attach') });
  }
  if (b.action === 'rename') {
    // Empty name = back to the automatic one.
    const chat = renameChat(String(b.id ?? ''), String(b.name ?? ''));
    return chat ? json({ ok: true, chat }) : json({ error: 'Chat not found.' }, 404);
  }
  if (b.action === 'archive') {
    // Hide (or restore) one or more chats. Reversible; nothing is deleted.
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 500) : [];
    return json({ ok: true, changed: setArchived(ids, b.archived !== false) });
  }
  if (b.action === 'switch') {
    // Change an existing chat's harness, model, or effort. The next message carries a handoff if the new harness missed anything.
    const id = String(b.id ?? '');
    const chat = getChat(id);
    if (!chat) return json({ error: 'Chat not found.' }, 404);
    if (engine.chatsReplying.includes(id) || listQueue().some((q) => q.chatId === id)) return json({ error: 'This chat is replying or has queued messages. Switch when it is idle.' }, 409);
    const harness = b.harness as HarnessId;
    if (!HARNESS_IDS.includes(harness)) return json({ error: 'Unknown harness.' }, 400);
    const why = harness === chat.harness ? null : unusable(harness, getControl().harnesses);
    if (why) return json({ error: why }, 400);
    const models = ADAPTERS[harness].models;
    const model = models.includes(b.model) ? b.model : models.find((m) => m.startsWith('claude-sonnet-')) ?? models[0];
    const effort = modelEffort()[model] === null ? null : EFFORTS.includes(b.effort) ? b.effort : modelEffort()[model];
    return json({ ok: true, chat: switchChat(id, harness, model, effort) });
  }
  if (b.action === 'fresh') {
    // Fresh start: keep the chat, drop its harness sessions. The next message gets a short handoff instead of a full re-read.
    const id = String(b.id ?? '');
    const chat = getChat(id);
    if (!chat) return json({ error: 'Chat not found.' }, 404);
    if (!chat.turns) return json({ error: 'This chat has not started yet.' }, 409);
    if (engine.chatsReplying.includes(id) || listQueue().some((q) => q.chatId === id)) return json({ error: 'This chat is replying or has queued messages. Start fresh when it is idle.' }, 409);
    const fresh = freshStart(id);
    engine.emit('change');
    return json({ ok: true, chat: fresh });
  }
  if (b.action === 'send') {
    const id = String(b.id ?? '');
    const sendTo = getChat(id);
    if (!sendTo) return json({ error: 'Chat not found.' }, 404);
    const message = String(b.message ?? '').slice(0, 50_000);
    if (!message.trim()) return json({ error: 'Empty message.' }, 400);
    if (sendTo.archived) setArchived([id], false); // talking to it again brings it back to the list
    // No room right now (a cycle, this chat still replying, or maxChats): wait in the queue instead of failing.
    // Also queue behind this chat's earlier queued messages, so they keep their order.
    return sendOrQueue(id, message);
  }
  if (b.action === 'resume') {
    // After a usage limit: queue "continue" to start a minute after the reset. One per limit stop.
    const id = String(b.id ?? '');
    if (!getChat(id)) return json({ error: 'Chat not found.' }, 404);
    const last = readMessages(id).at(-1);
    if (!last?.limited || !last.limitResetAt) return json({ error: 'This chat is not waiting on a usage limit reset.' }, 409);
    if (listQueue().some((q) => q.chatId === id)) return json({ error: 'A message is already queued in this chat.' }, 409);
    const at = new Date(Math.max(Date.now(), new Date(last.limitResetAt).getTime()) + 60_000).toISOString();
    enqueue(id, 'continue', at);
    engine.emit('change');
    return json({ ok: true, notBefore: at });
  }
  if (b.action === 'fallback') {
    // After a usage limit: move the chat to another harness (handoff on the next turn) and continue there. Only on the user's tap.
    const id = String(b.id ?? '');
    const chat = getChat(id);
    if (!chat) return json({ error: 'Chat not found.' }, 404);
    if (!readMessages(id).at(-1)?.limited) return json({ error: 'This chat is not stopped on a usage limit.' }, 409);
    if (engine.chatsReplying.includes(id) || listQueue().some((q) => q.chatId === id)) return json({ error: 'This chat is replying or has queued messages.' }, 409);
    const to = fallbackFor(chat.harness, chat.model, harnessesNow());
    if (!to) return json({ error: 'No other harness is turned on and free of limits.' }, 409);
    const why = unusable(to.harness as HarnessId, getControl().harnesses);
    if (why) return json({ error: why }, 400);
    const effort = modelEffort()[to.model] === null ? null : chat.effort && EFFORTS.includes(chat.effort) ? chat.effort : modelEffort()[to.model];
    switchChat(id, to.harness as HarnessId, to.model, effort);
    return sendOrQueue(id, 'continue');
  }
  if (b.action === 'unqueue') {
    // Cancel or edit a queued message: it leaves the queue and its text comes back.
    const q = unqueue(String(b.qid ?? ''));
    engine.emit('change');
    return q ? json({ ok: true, message: q.message }) : json({ error: 'That message already started or was removed.' }, 409);
  }
  return json({ error: 'unknown action' }, 400);
};
