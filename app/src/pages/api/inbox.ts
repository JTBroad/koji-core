import type { APIRoute } from 'astro';
import { listInbox, createItem, changeItem, deleteItem, getItem, setRunner, setSchedule, scheduleProblem, stopRepeat, morningIn, untilProblem, isMark, type Who, type InboxItem } from '../../lib/inbox';
import { getControl, modelEffort, EFFORTS } from '../../lib/control';
import { canonicalModel } from '../../lib/models';
import { harnessList, ADAPTERS, HARNESS_IDS, type HarnessId } from '../../lib/harnesses';
import { renderMarkdown } from '../../lib/markdown';
import { uploadChips } from '../../lib/files';
import { listProjects, setProjectStatus, blockedBy, nextTask, STATUSES, type ProjectStatus } from '../../lib/projects';
import { engine } from '../../lib/engine';
import { repeatProblem } from '../../lib/repeat';
import { agentName, named } from '../../lib/identity';
import { listChats, setArchived, getChat, linkTask } from '../../lib/chats';
import { markChat } from '../../lib/marks';
import { listQueue } from '../../lib/queue';
import { taskThread, followStatus } from '../../lib/task-threads';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const RANK = { open: 0, later: 1, done: 2 };
const who = (v: unknown): Who | undefined => (v === 'user' || v === 'koji' ? v : undefined);

// "2026-10-09 (koji): text" → date, who, and the text as markdown. Shows the agent's name, not "koji" (the files keep saying koji).
function updateView(u: string) {
  const m = u.match(/^(\d{4}-\d{2}-\d{2})\s*(?:\((\w+)\))?:?\s*([\s\S]*)$/);
  const by = m?.[2] ?? '';
  return { date: m?.[1] ?? '', who: by, name: by === 'koji' ? agentName() : by === 'user' ? 'You' : by, html: uploadChips(renderMarkdown(named(m ? m[3] : u))) };
}

export const GET: APIRoute = ({ url }) => {
  const all = listInbox();
  // ?brief=1: just the open items' titles, newest first (the empty chat's starters)
  if (url.searchParams.get('brief')) return json({ items: all.filter((i) => i.status === 'open' && !isMark(i)).sort((a, b) => b.created.localeCompare(a.created)).map((i) => ({ slug: i.slug, title: i.title, for: i.for })) });
  // Each task's thread: its chat, whether it's replying, and a message still waiting there
  const threads = new Map(listChats().filter((c) => c.task).map((c) => [c.task!, c.id]));
  const queue = listQueue().filter((q) => !q.fold), replying = engine.chatsReplying;
  const threadView = (slug: string) => {
    const id = threads.get(slug);
    return id ? { id, replying: replying.includes(id), waiting: queue.find((q) => q.chatId === id)?.message ?? null } : null;
  };
  const view = (i: InboxItem) => ({ ...i, mark: isMark(i), thread: threadView(i.slug), project: i.extra?.project ?? '', runner: i.extra?.model ? { harness: i.extra.harness ?? '', model: canonicalModel(i.extra.model), effort: i.extra.effort ?? '' } : null, repeat: i.extra?.repeat ?? '', repeatProblem: repeatProblem(i), blockedBy: blockedBy(i, all), bodyHtml: uploadChips(renderMarkdown(named(i.body))), updatesView: i.updates.map(updateView) });
  const hb = getControl().heartbeat;
  const runDefault = { harness: hb.harness, model: hb.model, effort: hb.effort ?? '' };
  // ?slug=: one item, for the task card in its thread
  const slug = url.searchParams.get('slug');
  if (slug !== null) {
    const one = all.find((i) => i.slug === slug);
    return one ? json({ item: { ...view(one), waitsOn: blockedBy(one, all).map((s) => ({ slug: s, title: all.find((i) => i.slug === s)?.title ?? s })) }, runDefault }) : json({ error: 'That task is gone.' }, 404);
  }
  const items = all
    .map(view)
    // open, then later, then done; within that, waiting-on-user first; newest first
    .sort((a, b) => (a.status !== b.status ? RANK[a.status] - RANK[b.status] : a.for !== b.for ? (a.for === 'user' ? -1 : 1) : b.created.localeCompare(a.created)));
  const r = engine.current?.run;
  const projects = listProjects().map((p) => {
    const mine = all.filter((i) => i.extra?.project === p.name);
    return { ...p, goalHtml: renderMarkdown(named(p.goal)), open: mine.filter((i) => i.status === 'open').length, done: mine.filter((i) => i.status === 'done').length, next: nextTask(p.name, all)?.slug ?? null };
  });
  return json({
    items, projects, busy: r ? { id: r.id, job: r.job, items: r.items ?? [], started: r.started } : null,
    // For the Run now picker (same as chat's): what's switched on, and the default a beat uses.
    harnesses: harnessList(getControl().harnesses), modelEffort: modelEffort(),
    runDefault,
  });
};

// The one-at-a-time stack sends an answer again when it can't tell whether it arrived (lib/held.ts). Its id makes the second one a no-op.
const handled = new Set<string>();

export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  const id = typeof b.id === 'string' ? b.id.slice(0, 80) : '';
  if (id && handled.has(id)) return json({ ok: true, repeat: true });
  const res = act(b);
  if (id && res.ok) {
    handled.add(id);
    if (handled.size > 500) handled.delete(handled.values().next().value!);
  }
  return res;
};

function act(b: any): Response {
  if (b.action === 'create') {
    const title = String(b.title ?? '').trim();
    if (!title || title.length > 200) return json({ error: 'A title is required (200 characters max).' }, 400);
    const project = listProjects().find((p) => p.name === b.project)?.name;
    const forWho = who(b.for) ?? 'koji';
    const remind = String(b.remind ?? '').trim(), repeat = remind ? String(b.repeat ?? '').trim() : '';
    const problem = scheduleProblem(forWho, remind, repeat);
    if (problem) return json({ error: problem }, 400);
    // The model shown when it was made, unless that's the one background work uses anyway
    const h = String(b.harness ?? '') as HarnessId, model = String(b.model ?? ''), hb = getControl().heartbeat;
    const effort = modelEffort()[model] === null ? '' : EFFORTS.includes(b.effort) ? String(b.effort) : '';
    const own = forWho === 'koji' && HARNESS_IDS.includes(h) && ADAPTERS[h].models.includes(model) && !(h === hb.harness && model === canonicalModel(hb.model) && (!effort || effort === hb.effort));
    const extra = { ...(project ? { project } : {}), ...(own ? { harness: h, model, ...(effort ? { effort } : {}) } : {}), ...(remind ? { remind } : {}), ...(repeat ? { repeat } : {}) };
    const { item, path } = createItem(title, forWho, String(b.body ?? '').slice(0, 20_000), Object.keys(extra).length ? { extra } : {});
    // Files attached while writing it live in a chat with nothing said yet: that becomes its thread
    const chat = b.chat ? getChat(String(b.chat)) : null;
    if (chat && !chat.turns && !chat.task) linkTask(chat.id, item.slug, item.title);
    engine.markInboxChanged(item.slug);
    engine.commitOrQueue([path], `inbox: +1 for ${item.for} (${item.title.slice(0, 60)}) via app`);
    engine.emit('change');
    return json({ ok: true, slug: item.slug });
  }
  if (b.action === 'answer') {
    // A reply or a choice on a task: a message in its thread. If it can't run now it waits there; if it can't run at all, it's saved on the item for the next scan.
    const item = getItem(String(b.slug ?? ''));
    if (!item) return json({ error: 'Item not found.' }, 404);
    const text = String(b.text ?? '').trim().slice(0, 50_000);
    const choice = String(b.choice ?? '').trim();
    if (choice && !(item.extra?.choices ?? '').split('|').some((c) => c.trim() === choice)) return json({ error: 'That choice is no longer on this item.' }, 409);
    const message = choice ? `picked ${choice}.${text ? ` ${text}` : ''}` : text;
    if (!message) return json({ error: 'Empty message.' }, 400);
    const chat = taskThread(item.slug)!;
    if (chat.archived) setArchived([chat.id], false);
    const r = engine.sendOrQueue(chat.id, message);
    if (r.error && isMark(item)) return json({ error: r.error }, 409); // a normal chat: what's said isn't kept in the file, so it stays in the box
    if (r.error) engine.saveAnswer(item.slug, message);
    return json({ ok: true, chat: chat.id, queued: r.queued, saved: r.error });
  }
  if (b.action === 'mark') {
    // Later (until) or a reminder (remind, repeat) on a normal chat: a small item that brings it back.
    const until = String(b.until ?? '').trim(), remind = until ? '' : String(b.remind ?? '').trim(), repeat = remind ? String(b.repeat ?? '').trim() : '';
    const problem = untilProblem(until || remind) ?? scheduleProblem('user', remind, repeat);
    if (problem) return json({ error: problem }, 400);
    const res = markChat(String(b.chat ?? ''), until ? { until } : { remind, repeat });
    if ('error' in res) return json({ error: res.error }, 409);
    engine.commitOrQueue(res.paths, `inbox: +1 for user (${res.slug}), a chat ${until ? 'put away' : 'with a reminder'} via app`);
    engine.emit('change');
    return json({ ok: true, slug: res.slug });
  }
  if (b.action === 'unmark') {
    // Take that back: the chat is a plain one again.
    const item = getItem(String(b.slug ?? ''));
    if (!item || !isMark(item)) return json({ error: 'That is already gone.' }, 404);
    engine.commitOrQueue([deleteItem(item.slug)!], `inbox: -1 (${item.slug}), the chat is a plain one again via app`);
    engine.emit('change');
    return json({ ok: true });
  }
  if (b.action === 'change') {
    // until: when a Later item comes back. "tomorrow" (the phone's button) is 9:00 on this machine's clock; none = 30 days.
    const until = b.until === 'tomorrow' ? morningIn(1) : String(b.until ?? '').trim();
    const problem = b.status === 'later' && until ? untilProblem(until) : null;
    if (problem) return json({ error: problem }, 400);
    const res = changeItem(String(b.slug ?? ''), {
      until: until || undefined,
      update: typeof b.update === 'string' ? b.update.slice(0, 5_000) : undefined,
      for: who(b.for),
      status: b.status === 'done' || b.status === 'open' || b.status === 'later' ? b.status : undefined,
    });
    if (!res) return json({ error: 'Item not found.' }, 404);
    if (res.path) {
      engine.markInboxChanged(res.item.slug);
      if (b.status === 'done' || b.status === 'open') followStatus(res.item.slug); // its thread archives with it, and comes back with it
      engine.commitOrQueue([res.path], `inbox: update ${res.item.slug}${res.next ? ' (next round set)' : ''} via app`);
      engine.emit('change');
    }
    // next: a repeating item's next round; until: when a parked one comes back
    return json({ ok: true, next: res.next, until: res.item.status === 'later' ? res.item.extra?.until : undefined });
  }
  if (b.action === 'stop-repeat') {
    const res = stopRepeat(String(b.slug ?? ''));
    if (!res) return json({ error: 'Item not found.' }, 404);
    if (res.path) {
      engine.markInboxChanged(res.item.slug);
      engine.commitOrQueue([res.path], `inbox: ${res.item.slug} stopped repeating via app`);
      engine.emit('change');
    }
    return json({ ok: true, done: res.item.status === 'done' });
  }
  if (b.action === 'delete') {
    const item = getItem(String(b.slug ?? ''));
    const path = item && deleteItem(item.slug);
    if (!item || !path) return json({ error: 'Item not found.' }, 404);
    engine.commitOrQueue([path], `inbox: -1 (${item.title.slice(0, 60)}) via app`);
    engine.emit('change');
    return json({ ok: true });
  }
  if (b.action === 'runner') {
    // The model a beat on this item uses. Empty model = back to the heartbeat's default.
    const model = String(b.model ?? '');
    let r = { harness: '', model: '', effort: '' };
    if (model) {
      const harness = String(b.harness ?? '') as HarnessId;
      if (!HARNESS_IDS.includes(harness) || !ADAPTERS[harness].models.includes(model)) return json({ error: 'That harness can’t run that model.' }, 400);
      r = { harness, model, effort: modelEffort()[model] === null ? '' : EFFORTS.includes(b.effort) ? b.effort : (modelEffort()[model] ?? '') };
    }
    const res = setRunner(String(b.slug ?? ''), r);
    if (!res) return json({ error: 'Item not found.' }, 404);
    if (res.path) {
      engine.commitOrQueue([res.path], `inbox: ${res.item.slug} runs on ${r.model || 'the default model'} via app`);
      engine.emit('change');
    }
    return json({ ok: true });
  }
  if (b.action === 'schedule') {
    // remind: '' clears the schedule (and its repeat).
    const res = setSchedule(String(b.slug ?? ''), { remind: String(b.remind ?? ''), repeat: String(b.repeat ?? '') });
    if (!res) return json({ error: 'Item not found.' }, 404);
    if (typeof res === 'string') return json({ error: res }, 400);
    if (res.path) {
      engine.markInboxChanged(res.item.slug);
      engine.commitOrQueue([res.path], `inbox: ${res.item.slug} ${res.item.extra?.remind ? `scheduled for ${res.item.extra.remind}` : 'schedule cleared'} via app`);
      engine.emit('change');
    }
    return json({ ok: true });
  }
  if (b.action === 'project-status') {
    const status = String(b.status ?? '') as ProjectStatus;
    const path = STATUSES.includes(status) ? setProjectStatus(String(b.project ?? ''), status) : null;
    if (!path) return json({ error: 'Project not found.' }, 404);
    engine.commitOrQueue([path], `projects: ${b.project} is now ${status} via app`);
    engine.emit('change');
    return json({ ok: true });
  }
  return json({ error: 'unknown action' }, 400);
}
