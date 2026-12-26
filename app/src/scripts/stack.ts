// One at a time (projects/koji-app/plans/10-one-list.md, step 4): everything that needs you, one question per screen.
// Answering shows the next one right away; the answer itself waits a few seconds for Undo (lib/held.ts).
// chat.astro owns the page and the list; this file owns #stack.
import { $, esc, toast, showError, AGENT } from './ui';
import { whenText } from './when';
import { choicesOf, laterHtml, laterPick, projName, titleHtml, type TaskItem } from './one-list';
import { groupTasks, stackAt, why, type TaskRow } from '../lib/one-list';
import { holder, HOLD_MS, type Held } from '../lib/held';

interface Page {
  tasks: () => TaskRow[];
  reload: () => Promise<void>; // the list and the open thread
  retask: () => void; // held answers changed: put them over the rows and redraw
  open: (slug: string, text: string) => void; // the task's thread, with what was typed here
  back: () => void; // to the list
  codeCopy: (html: string) => string;
}

const KEY = 'koji.held.';
const store = {
  put: (h: Held) => { try { localStorage.setItem(KEY + h.id, JSON.stringify(h)); } catch { /* full or blocked: it still goes out, just without a spare copy */ } },
  drop: (id: string) => localStorage.removeItem(KEY + id),
  all: () => Object.keys(localStorage).filter((k) => k.startsWith(KEY)).flatMap((k) => { try { return [JSON.parse(localStorage.getItem(k)!) as Held]; } catch { localStorage.removeItem(k); return []; } }),
};

export function mountStack(page: Page) {
  let on = false, order: string[] = [], cur: string | null = null;
  let shownAt = 0; // when the current one came up
  const drafts = new Map<string, string>(); // what's typed, per task
  const texts = new Map<string, { at: string; item: TaskItem }>();
  const loading = new Set<string>();
  const box = $('stack-msg') as HTMLTextAreaElement;
  const row = (slug: string | null) => page.tasks().find((t) => t.slug === slug);
  const grow = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight}px`; };
  const later = (open: boolean) => { $('stack-later-panel').classList.toggle('hidden', !open); $('stack-later').setAttribute('aria-expanded', String(open)); };
  const laterOpen = () => !$('stack-later-panel').classList.contains('hidden');

  const held = holder({
    send: async (body) => {
      const s = JSON.stringify(body);
      // keepalive: it still goes out when the page is closing (browsers allow that up to 64 KB)
      const r = await fetch('/api/inbox', { method: 'POST', headers: { 'content-type': 'application/json' }, body: s, keepalive: s.length < 20_000 }).catch(() => null);
      if (!r || r.status >= 502) return 'offline';
      if (r.status === 401) { location.href = '/login'; return new Promise(() => {}); } // the copy stays, so it goes out after the login
      return r.ok ? null : { error: (await r.json().catch(() => null))?.error ?? `Error ${r.status}` };
    },
    store,
    changed: page.retask,
    settled: (h, error) => {
      if (error) {
        const text = String(h.body.text ?? '');
        if (text && !drafts.get(h.slug)) drafts.set(h.slug, text);
        // The Undo of a newer answer may be showing, and a toast would take its place
        (store.all().length ? showError : toast)(`Not sent: “${h.title}”. ${error}`);
        page.retask();
      }
      void page.reload().catch(() => {});
    },
  });

  /** Take an answer: the next one shows, and this one goes out in a few seconds. */
  function take(said: string, body: Record<string, unknown>, as: Partial<TaskRow>) {
    const t = row(cur);
    if (!t) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`, typed = box.value;
    if (body.action === 'answer') drafts.delete(t.slug);
    box.value = '';
    later(false);
    held.hold({ id, slug: t.slug, title: t.title, body: { ...body, slug: t.slug, id }, as, at: t.at, by: Date.now() + HOLD_MS });
    toast(said, { label: 'Undo', run: () => {
      if (!held.undo(id)) return toast('Already sent. Open its thread to add to it');
      if (typed) drafts.set(t.slug, typed);
      show(t.slug);
    } }, HOLD_MS);
  }
  const answer = (choice: string) => { const text = box.value.trim(); if (choice || text) take(choice || 'Answered', { action: 'answer', text, ...(choice ? { choice } : {}) }, { run: 'queued' }); };
  /** A second tap of a double tap lands on the next question's button: it doesn't count. */
  const settledIn = () => performance.now() - shownAt > 400;

  async function load(slug: string | undefined) {
    const t = slug && row(slug), key = t && `${t.slug} ${t.at}`;
    if (!t || !key || texts.get(t.slug)?.at === t.at || loading.has(key)) return;
    loading.add(key);
    const r = await fetch(`/api/inbox?slug=${encodeURIComponent(t.slug)}`).catch(() => null);
    const item = r?.ok ? (await r.json().catch(() => null))?.item : null;
    loading.delete(key);
    if (item) { texts.set(t.slug, { at: t.at, item }); if (on && cur === t.slug) draw(); }
  }

  const last = new Map<string, string>();
  const set = (id: string, html: string) => { if (last.get(id) !== html) { $(id).innerHTML = html; last.set(id, html); } };
  const dayText = (d: string) => (d ? new Date(`${d}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' }) : '');
  let drawnFor: string | null | undefined; // the task on screen; undefined = nothing drawn yet

  function draw() {
    if (!on) return;
    const now = Date.now(), g = groupTasks(page.tasks(), now), s = stackAt(order, cur, g.needs.map((t) => t.slug));
    // Answered somewhere else while you type here: leave it, or your words would land on another question
    if (cur && s.cur !== cur && document.activeElement === box && box.value.trim()) return;
    ({ order, cur } = s);
    const t = row(cur), n = cur ? s.list.indexOf(cur) : -1;
    $('stack-n').textContent = t ? `${n + 1} of ${s.list.length}` : 'All clear';
    set('stack-pips', s.list.length > 1 && s.list.length <= 14 ? s.list.map((x) => `<i class="h-1.5 rounded-full ${x === cur ? 'w-4 bg-amber-500' : 'w-1.5 bg-stone-300 dark:bg-stone-700'}"></i>`).join('') : '');
    $('stack-foot').classList.toggle('hidden', !t);
    if (!t) {
      const mine = g.rest.length;
      set('stack-card', `<div class="text-center"><h2 class="text-xl font-semibold">Nothing needs you</h2><p class="mt-1.5 text-sm text-stone-500">${mine ? `${esc(AGENT)} has ${mine} task${mine === 1 ? '' : 's'}.` : 'Nothing is waiting on anyone.'}</p><button type="button" data-stack-back class="btn mt-5">Back to the list</button></div>`);
    } else {
      const i = texts.get(t.slug)?.item, w = why(t, now), up = i?.mark ? undefined : i?.updatesView.at(-1);
      set('stack-card', `<p class="text-sm text-stone-500"><span class="${w.hot ? 'font-medium text-red-700 dark:text-red-300' : ''}">${esc(w.text)}</span>${t.project ? ` · ${esc(projName(t.project))}` : ''}</p>
        <h2 class="mt-1.5 text-balance text-2xl font-semibold leading-tight">${titleHtml(t.title)}</h2>
        ${i ? `<div class="md mt-3">${page.codeCopy(i.bodyHtml)}</div>${up ? `<div class="mt-4 border-t border-stone-200 pt-3 text-sm dark:border-stone-800"><p class="text-xs text-stone-500">Latest: ${esc(up.name || 'Note')} · ${esc(dayText(up.date))}</p><div class="md mt-1">${page.codeCopy(up.html)}</div></div>` : ''}` : '<p class="mt-3 text-sm text-stone-500">Loading…</p>'}`);
      const picks = i ? choicesOf(i) : [];
      const pick = (attrs: string, label: string, best: boolean, key: number) => `<button type="button" ${attrs} class="flex min-h-12 w-full items-center gap-3 rounded-xl px-4 py-2 text-left font-medium ${best ? 'bg-stone-900 text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-stone-300' : 'border border-stone-300 bg-white hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-900 dark:hover:bg-stone-800'}"><span class="min-w-0 flex-1">${esc(label)}</span>${best && picks.length > 1 ? `<span class="text-xs font-normal opacity-70">${esc(AGENT)}’s pick</span>` : ''}<kbd class="font-sans text-xs opacity-50 max-md:hidden pointer-coarse:hidden">${key}</kbd></button>`;
      // No answer buttons: it's something you do yourself, so the button is Done
      set('stack-picks', !i ? '' : picks.length ? picks.map((c, k) => pick(`data-stack-pick="${esc(c.label)}"`, c.label, c.best, k + 1)).join('') : pick('data-stack-done', i.repeat ? 'Done for this round' : 'Done', false, 1));
      box.placeholder = picks.length ? 'Add a note, or answer in your own words' : `Or tell ${AGENT} something`;
      ($('stack-prev') as HTMLButtonElement).disabled = n <= 0;
      ($('stack-skip') as HTMLButtonElement).disabled = n >= s.list.length - 1;
      void load(t.slug); void load(s.list[n + 1]);
    }
    if (drawnFor !== cur) {
      const first = drawnFor === undefined;
      drawnFor = cur; shownAt = performance.now();
      box.value = drafts.get(cur ?? '') ?? ''; grow(); later(false);
      window.scrollTo(0, 0);
      if (!first) $('stack-card').focus({ preventScroll: true }); // off the box, so the number keys work, and a screen reader reads the new one
    }
  }
  /** Go to one by hand. */
  function show(slug: string | undefined) { if (slug) { cur = slug; page.retask(); } }
  const step = (by: number) => { const l = stackAt(order, cur, groupTasks(page.tasks(), Date.now()).needs.map((t) => t.slug)); if (l.cur) show(l.list[l.list.indexOf(l.cur) + by]); };

  function toggleLater() {
    if (laterOpen()) return later(false);
    $('stack-later-panel').innerHTML = laterHtml('stack-date');
    later(true);
  }
  box.addEventListener('input', () => { if (cur) drafts.set(cur, box.value); grow(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(pointer: coarse)').matches) { e.preventDefault(); if (!e.repeat) answer(''); } });
  $('stack-form').onsubmit = (e) => { e.preventDefault(); answer(''); };
  $('stack-back').onclick = page.back;
  $('stack-prev').onclick = () => step(-1);
  $('stack-skip').onclick = () => step(1);
  $('stack-open').onclick = () => { if (cur) { const s = cur, text = box.value; drafts.delete(s); page.open(s, text); } };
  $('stack-later').onclick = toggleLater;
  $('stack-later-panel').addEventListener('click', (e) => {
    const until = laterPick(e.target as HTMLElement, 'stack-date');
    if (until && settledIn()) take(`Back ${whenText(until).replace(/^Tomorrow/, 'tomorrow')}`, { action: 'change', status: 'later', until }, { status: 'later', until });
  });
  $('stack').addEventListener('click', (e) => {
    const el = e.target as HTMLElement;
    if (!el.closest('#stack-later, #stack-later-panel')) later(false);
    if (el.closest('[data-stack-back]')) return page.back();
    if (!settledIn()) return;
    const p = el.closest('[data-stack-pick]') as HTMLElement | null;
    if (p) answer(p.dataset.stackPick!);
    else if (el.closest('[data-stack-done]')) take('Done', { action: 'change', status: 'done' }, { status: 'done' });
  });
  document.addEventListener('keydown', (e) => {
    if (!on || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    if (e.key === 'Escape') { if (laterOpen()) later(false); else if (el === box) $('stack-card').focus(); else page.back(); return; }
    if (e.repeat || laterOpen() || el.closest('input, textarea, select, [contenteditable]')) return; // a held key must not answer the next one too
    if (/^[1-3]$/.test(e.key)) ($('stack-picks').children[Number(e.key) - 1] as HTMLElement | undefined)?.click();
    else if (e.key.toLowerCase() === 'l' && cur) { toggleLater(); ($('stack-later-panel').querySelector('button') as HTMLElement | null)?.focus(); }
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
    else return;
    e.preventDefault();
  });
  // The page may never come back from here, so nothing waits any longer
  document.addEventListener('visibilitychange', () => { if (document.hidden) held.sendNow(); });
  addEventListener('pagehide', () => held.sendNow());

  /** An answer from a page that closed before it could be sent. Call it once the list is loaded. */
  async function recover() {
    const { sent, again } = held.leftovers(page.tasks(), Date.now());
    if (sent.length) { page.retask(); toast(sent.length === 1 ? `Sending your answer from before: “${sent[0].title}”` : `Sending ${sent.length} answers from before`); }
    if (again) setTimeout(() => void page.reload().then(recover).catch(() => {}), again + 100);
  }

  return {
    draw, recover,
    on: () => on,
    /** The task on screen, to mark its row in the list. */
    current: () => (on ? cur : null),
    start() { on = true; order = []; cur = null; drawnFor = undefined; },
    /** Leaving for a thread or the list. Opening the very task whose answer still waits sends it first. */
    leave(slug?: string | null) { on = false; if (slug) held.sendNow(slug); },
    over: held.over, arrived: held.arrived,
  };
}
