import type { APIRoute } from 'astro';
import { listInbox, createItem, changeItem, deleteItem, getItem, setRunner, setSchedule, scheduleProblem, type Who } from '../../lib/inbox';
import { getControl, modelEffort, EFFORTS } from '../../lib/control';
import { canonicalModel } from '../../lib/models';
import { harnessList, ADAPTERS, HARNESS_IDS, type HarnessId } from '../../lib/harnesses';
import { renderMarkdown } from '../../lib/markdown';
import { uploadChips } from '../../lib/files';
import { listProjects, setProjectStatus, blockedBy, nextTask, STATUSES, type ProjectStatus } from '../../lib/projects';
import { engine } from '../../lib/engine';
import { repeatProblem } from '../../lib/repeat';
import { agentName, named } from '../../lib/identity';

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
  if (url.searchParams.get('brief')) return json({ items: all.filter((i) => i.status === 'open').sort((a, b) => b.created.localeCompare(a.created)).map((i) => ({ slug: i.slug, title: i.title, for: i.for })) });
  const items = all
    .map((i) => ({ ...i, project: i.extra?.project ?? '', runner: i.extra?.model ? { harness: i.extra.harness ?? '', model: canonicalModel(i.extra.model), effort: i.extra.effort ?? '' } : null, repeat: i.extra?.repeat ?? '', repeatProblem: repeatProblem(i), blockedBy: blockedBy(i, all), bodyHtml: uploadChips(renderMarkdown(named(i.body))), updatesView: i.updates.map(updateView) }))
    // open, then later, then done; within that, waiting-on-user first; newest first
    .sort((a, b) => (a.status !== b.status ? RANK[a.status] - RANK[b.status] : a.for !== b.for ? (a.for === 'user' ? -1 : 1) : b.created.localeCompare(a.created)));
  const r = engine.current?.run;
  const projects = listProjects().map((p) => {
    const mine = all.filter((i) => i.extra?.project === p.name);
    return { ...p, goalHtml: renderMarkdown(named(p.goal)), open: mine.filter((i) => i.status === 'open').length, done: mine.filter((i) => i.status === 'done').length, next: nextTask(p.name, all)?.slug ?? null };
  });
  const hb = getControl().heartbeat;
  return json({
    items, projects, busy: r ? { id: r.id, job: r.job, items: r.items ?? [], started: r.started } : null,
    // For the Run now picker (same as chat's): what's switched on, and the default a beat uses.
    harnesses: harnessList(getControl().harnesses), modelEffort: modelEffort(),
    runDefault: { harness: hb.harness, model: hb.model, effort: hb.effort ?? '' },
  });
};

export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  if (b.action === 'create') {
    const title = String(b.title ?? '').trim();
    if (!title || title.length > 200) return json({ error: 'A title is required (200 characters max).' }, 400);
    const project = listProjects().find((p) => p.name === b.project)?.name;
    const forWho = who(b.for) ?? 'koji';
    const remind = String(b.remind ?? '').trim(), repeat = remind ? String(b.repeat ?? '').trim() : '';
    const problem = scheduleProblem(forWho, remind, repeat);
    if (problem) return json({ error: problem }, 400);
    const extra = { ...(project ? { project } : {}), ...(remind ? { remind } : {}), ...(repeat ? { repeat } : {}) };
    const { item, path } = createItem(title, forWho, String(b.body ?? '').slice(0, 20_000), Object.keys(extra).length ? { extra } : {});
    engine.markInboxChanged(item.slug);
    engine.commitOrQueue([path], `inbox: +1 for ${item.for} (${item.title.slice(0, 60)}) via app`);
    engine.emit('change');
    return json({ ok: true, slug: item.slug });
  }
  if (b.action === 'change') {
    const res = changeItem(String(b.slug ?? ''), {
      update: typeof b.update === 'string' ? b.update.slice(0, 5_000) : undefined,
      for: who(b.for),
      status: b.status === 'done' || b.status === 'open' || b.status === 'later' ? b.status : undefined,
    });
    if (!res) return json({ error: 'Item not found.' }, 404);
    if (res.path) {
      engine.markInboxChanged(res.item.slug);
      engine.commitOrQueue(
        res.next ? [res.path, res.next.path] : [res.path],
        `inbox: update ${res.item.slug}${res.next ? ' (+ next repeat)' : ''} via app`,
      );
      engine.emit('change');
    }
    return json({ ok: true });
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
};
