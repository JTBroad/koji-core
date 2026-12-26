// New thread → Remind me / Run later (projects/koji-app/plans/10-one-list.md, step 6): what's typed in the composer becomes a
// task instead of a message. This file owns #new-acts and #new-when; chat.astro owns the composer.
import { $, esc, toast, showError, AGENT } from './ui';
import { whenPop, applyWhen, whenText, REPEAT_WORD } from './when';
import { projName } from './one-list';
import { splitTask } from '../lib/one-list';
import type { Runner } from './picker';

interface Page {
  box: () => HTMLTextAreaElement;
  runner: () => Runner; // the model the composer shows
  chat: () => string | null; // made by an attachment, nothing said in it yet
  projects: () => { name: string; status: string }[];
  added: (text: string) => Promise<void>; // clear that text from the composer, back to the list
  back: (text: string, chat: string | null) => Promise<void>; // Undo: the new thread again, with the text
}

const whenIn = (at: string) => whenText(at).replace(/^Tomorrow/, 'tomorrow');

export function mountNewTask(page: Page) {
  let who: 'user' | 'koji' | null = null, at = '', repeat = '', project = '', busy = false;

  function draw() {
    $('new-remind').setAttribute('aria-pressed', String(who === 'user')); $('new-run').setAttribute('aria-pressed', String(who === 'koji'));
    $('new-when').classList.toggle('hidden', !who);
    if (!who) return;
    const every = at && repeat ? `, ${REPEAT_WORD[repeat]}` : '';
    const go = who === 'koji' ? (at ? `Run ${whenIn(at)}${every}` : 'Run when there’s room') : at ? `Remind me ${whenIn(at)}${every}` : 'Add to Needs you';
    const ps = page.projects().filter((p) => p.status !== 'done');
    $('new-when').innerHTML = `${whenPop(at, repeat, who === 'koji')}
      ${ps.length ? `<label class="mt-2.5 flex items-center gap-2 px-1 text-xs text-stone-500">Project<select id="new-project" class="pick min-w-0 flex-1"><option value="">None</option>${ps.map((p) => `<option value="${esc(p.name)}" ${p.name === project ? 'selected' : ''}>${esc(projName(p.name))}</option>`).join('')}</select></label>` : ''}
      <button type="button" id="new-go" class="btn btn-primary mt-3 w-full">${esc(go)}</button>`;
  }
  function pick(w: 'user' | 'koji') {
    who = who === w ? null : w;
    if (who === 'koji' && repeat === 'min') repeat = ''; // a run every minute costs money
    draw();
    if (who) $('new-when').scrollIntoView({ block: 'nearest' });
  }
  function reset() { who = null; at = repeat = project = ''; draw(); }

  async function add() {
    const typed = page.box().value, text = typed.trim(), t = splitTask(text);
    if (!t.title) { toast(who === 'koji' ? `Type what ${AGENT} should do first` : 'Type what it’s about first'); page.box().focus(); return; }
    if (at && new Date(at).getTime() <= Date.now()) return toast('That time has already passed');
    if (busy || !who) return;
    busy = true; ($('new-go') as HTMLButtonElement).disabled = true;
    const chat = page.chat(), koji = who === 'koji', said = koji ? (at ? `Runs ${whenIn(at)}` : `${AGENT} gets to it in the background`) : at ? `Reminds you ${whenIn(at)}` : 'Added to Needs you';
    const post = (body: object) => fetch('/api/inbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    const r = await post({ action: 'create', ...t, for: who, remind: at, repeat, project, chat, ...(koji ? page.runner() : {}) });
    const j = await r?.json().catch(() => null);
    busy = false;
    if (!r?.ok || !j?.slug) { draw(); return showError(j?.error ?? 'Could not reach the app. Nothing was added.'); }
    const was = { who, at, repeat, project };
    reset();
    await page.added(typed);
    toast(said, { label: 'Undo', run: async () => {
      const d = await post({ action: 'delete', slug: j.slug });
      if (!d?.ok) return toast('Could not undo it. It is still in the list');
      await page.back(text, chat);
      ({ who, at, repeat, project } = was); draw();
    } });
  }

  $('new-remind').onclick = () => pick('user');
  $('new-run').onclick = () => pick('koji');
  $('new-when').addEventListener('click', (e) => {
    const el = e.target as HTMLElement, w = el.closest('[data-w]') as HTMLElement | null;
    if (el.closest('#new-go')) return void add();
    if (w) { ({ at, repeat } = applyWhen(w.dataset.w!, w.dataset.v ?? '', at, repeat)); draw(); }
  });
  $('new-when').addEventListener('change', (e) => { if ((e.target as HTMLElement).id === 'new-project') project = (e.target as HTMLSelectElement).value; });
  return { reset, show: (on: boolean) => { $('new-acts').classList.toggle('hidden', !on); if (!on && who) reset(); } };
}
