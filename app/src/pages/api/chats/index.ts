import type { APIRoute } from 'astro';
import { listChats, createChat, checkFolder, setChatFolder, moveChat, suggestFolders, setChatDir, renameChat, setArchived, setPinned, setChatProject, getChat, readMessages, switchChat, previewOf, searchChats, sideBlocker, createSideChat, detachSideChat, forkBlocker, forkChat, createAlongside, wantsAlongside, deleteChat, freshStart, mainThread, rolloverReason, setVoice, type HarnessId } from '../../../lib/chats';
import { harnessList, unusable, ADAPTERS, HARNESS_IDS } from '../../../lib/harnesses';
import { engine } from '../../../lib/engine';
import { modelEffort, EFFORTS, getControl } from '../../../lib/control';
import { branchOf } from '../../../lib/git';
import { listQueue, enqueue, unqueue } from '../../../lib/queue';
import { closeTasks, queuedTasks } from '../../../lib/task-threads';
import { taskRows, searchTasks } from '../../../lib/task-rows';
import { limitedHarnesses } from '../../../lib/runs';
import { fallbackFor } from '../../../lib/fallback';
import { listProjects, briefOf, briefStamp } from '../../../lib/projects';
import { renderMarkdown } from '../../../lib/markdown';
import { openSuggestions, answerSuggestion } from '../../../lib/suggestions';

// Every harness for the UI, flagged when it's sitting on a usage limit.
function harnessesNow() {
  const limited = limitedHarnesses();
  return harnessList(getControl().harnesses).map((h) => ({ ...h, limited: limited.has(h.id) }));
}

// Start a chat turn now, or queue it if there's no room (or earlier messages are waiting).
function sendOrQueue(id: string, message: string) {
  const r = engine.sendOrQueue(id, message);
  return r.error ? json({ error: r.error }, 409) : json({ ok: true, ...r });
}

// Run a message side by side with this chat's reply: a forked chat that reports back here. If it can't start, the message waits in the queue.
function startSide(mainId: string, message: string) {
  const main = getChat(mainId);
  if (!main) return json({ error: 'Chat not found.' }, 404);
  const side = createAlongside(main, message);
  const err = engine.run('chat', 'manual', { chatId: side.id, message });
  if (err) { deleteChat(side.id); enqueue(mainId, message); engine.emit('change'); return json({ ok: true, queued: true, note: err }); }
  engine.emit('change');
  return json({ ok: true, alongside: side.id });
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export const GET: APIRoute = ({ url }) => {
  // ?q=words: just the ids of chats whose messages match, and the tasks that do, for the list's search box
  const q = url.searchParams.get('q');
  if (q !== null) return json({ ids: searchChats(q.slice(0, 200)), tasks: searchTasks(q.slice(0, 200)) });
  // ?brief=<project>: projects/<name>/brief.md as HTML, for the Brief panel
  const brief = url.searchParams.get('brief');
  if (brief !== null) {
    const b = briefOf(brief);
    return json(b ? { html: renderMarkdown(b.text), updated: b.updated, path: `projects/${brief}/brief.md` } : { html: null, updated: '', path: `projects/${brief}/brief.md` });
  }
  const replying = engine.chatsReplying;
  const chats = listChats();
  // Tasks a run is on now: a beat's items, or a reply in the task's thread
  const working = new Set([...engine.active.values()].flatMap((a) => (a.run.job === 'beat' ? a.run.items ?? [] : a.run.job === 'chat' ? chats.find((c) => c.id === a.run.items?.[0])?.task ?? [] : [])));
  return json({
    chats: chats.map((c) => ({ ...c, preview: previewOf(c), ...(c.folder ? { branch: branchOf(c.folder) } : {}) })),
    folderSuggestions: suggestFolders([...new Set(chats.map((c) => c.folder).filter((f): f is string => !!f))]),
    harnesses: harnessesNow(),
    modelEffort: modelEffort(),
    // solo: a non-chat job holding the repo; replying: chats working now; full: no room for another chat
    busy: { solo: engine.soloJob, replying, full: replying.length >= getControl().maxChats },
    leftovers: engine.leftoverJobs,
    queue: listQueue().filter((q) => !q.fold), // a pending fold-in is Koji's, not a message to edit or run alongside
    alongside: getControl().alongside !== false,
    // Cards in the chat list: name, status, and the goal's first line as the "where it stands" line
    projects: listProjects().map((p) => ({ name: p.name, status: p.status, line: p.goal.trim().split(/\s*\n/)[0].slice(0, 140), briefAt: briefStamp(p.name) })),
    // The new list's tasks (scripts/one-list.ts)
    tasks: taskRows(working, queuedTasks()),
    // The Yes / No strip at the top of the list
    suggestions: openSuggestions(),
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
  if (b.action === 'fork') {
    // /fork: a new chat with this chat's thread up to its last finished reply. The original is untouched.
    const src = getChat(String(b.id ?? ''));
    if (!src) return json({ error: 'Chat not found.' }, 404);
    const why = forkBlocker(src, engine.chatsReplying.includes(src.id));
    if (why) return json({ error: why }, 409);
    return json({ ok: true, chat: forkChat(src) });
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
    // A task's thread: archiving it marks the task done, restoring reopens it.
    const tasks = closeTasks(ids, b.archived !== false);
    const changed = setArchived(ids, b.archived !== false);
    if (tasks.paths.length) engine.commitOrQueue(tasks.paths, `inbox: ${tasks.slugs.length === 1 ? tasks.slugs[0] : `${tasks.slugs.length} tasks`} ${b.archived !== false ? 'done' : 'reopened'} from the chat list via app`);
    for (const s of tasks.slugs) engine.markInboxChanged(s);
    engine.emit('change');
    return json({ ok: true, changed, tasks: tasks.slugs.length, next: tasks.next });
  }
  if (b.action === 'pin') {
    // Pin (or unpin) chats to the top of the list. Reversible.
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 500) : [];
    const changed = setPinned(ids, b.pinned !== false);
    engine.emit('change');
    return json({ ok: true, changed });
  }
  if (b.action === 'project') {
    // File chats under a project, or make them loose again (project: null). Reversible.
    const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 500) : [];
    const name = b.project ? String(b.project) : null;
    if (name && !listProjects().some((p) => p.name === name)) return json({ error: 'No such project.' }, 404);
    const changed = setChatProject(ids, name);
    engine.emit('change');
    return json({ ok: true, changed });
  }
  if (b.action === 'main') {
    // Open a project's main thread, making it on first use (first usable harness, its default model)
    const project = String(b.project ?? '');
    if (!listProjects().some((p) => p.name === project)) return json({ error: 'No such project.' }, 404);
    const harness = harnessesNow().find((h) => h.enabled && h.available && !h.limited)?.id as HarnessId | undefined;
    if (!harness) return json({ error: 'No harness is turned on and free right now.' }, 409);
    const models = ADAPTERS[harness].models;
    const model = models.find((m) => m.startsWith('claude-sonnet-')) ?? models[0];
    const chat = mainThread(project, harness, model, modelEffort()[model] ?? null);
    engine.emit('change');
    return json({ ok: true, chat });
  }
  if (b.action === 'suggestion') {
    // Answer a project suggestion. Yes makes the project (if new) and files the chats; No is remembered.
    const r = answerSuggestion(String(b.sid ?? ''), b.yes === true);
    if ('error' in r) return json({ error: r.error }, 409);
    if (r.paths.length) engine.commitOrQueue(r.paths, `projects: +${r.project} from a chat-list suggestion via app`);
    engine.emit('change');
    return json({ ok: true, ...r });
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
    setVoice(id, b.voice === true); // from voice mode: the reply starts with a spoken part
    if (sendTo.archived) setArchived([id], false); // talking to it again brings it back to the list
    // A main thread rolls over between turns: a fresh session that starts from the project brief plus a short catch-up
    const roll = !engine.chatsReplying.includes(id) && !listQueue().some((q) => q.chatId === id) ? rolloverReason(sendTo) : null;
    if (roll) freshStart(id, `New segment: ${roll}, so this reply starts a fresh session from the project brief and a short catch-up. Everything above stays here.`);
    // "run now" / "side by side" while this chat is replying: skip the queue (never inside a side chat: no side runs of side runs)
    if (getControl().alongside !== false && engine.chatsReplying.includes(id) && !sendTo.alongsideOf && wantsAlongside(message)) return startSide(id, message);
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
  if (b.action === 'alongside') {
    // The Run alongside button on a queued message
    if (getControl().alongside === false) return json({ error: 'Side-by-side runs are off (alongside in state/control.json).' }, 409);
    const q = unqueue(String(b.qid ?? ''));
    if (!q) return json({ error: 'That message already started or was removed.' }, 409);
    return startSide(q.chatId, q.message);
  }
  if (b.action === 'unalongside') {
    // The toast's Undo: stop the side run, drop its chat, and put the message back in the main chat's queue
    const side = getChat(String(b.id ?? ''));
    if (!side?.alongsideOf || side.landed) return json({ error: 'Too late to undo: it already finished.' }, 409);
    const message = readMessages(side.id).filter((m) => m.role === 'user').at(-1)?.text ?? '';
    const run = engine.runForChat(side.id);
    if (run) engine.stop('stopped', run);
    deleteChat(side.id); // finish() then finds no chat and lands nothing
    if (message) enqueue(side.alongsideOf, message);
    engine.drainQueue();
    engine.emit('change');
    return json({ ok: true });
  }
  if (b.action === 'unqueue') {
    // Cancel or edit a queued message: it leaves the queue and its text comes back.
    const q = unqueue(String(b.qid ?? ''));
    engine.drainQueue(); // removing a timed "continue" can free the message behind it
    engine.emit('change');
    return q ? json({ ok: true, message: q.message }) : json({ error: 'That message already started or was removed.' }, 409);
  }
  return json({ error: 'unknown action' }, 400);
};
