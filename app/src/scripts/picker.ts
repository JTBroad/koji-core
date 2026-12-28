// The harness · model · effort pill, the same one chat's composer uses: one pill shows the choice, tapping it opens
// three selects. Used by the inbox's Run now; chat keeps its own panel (it also switches live chats) but shares modelLabel, EFFORTS and the option lists below.
import { esc } from './ui';

export type Harness = { id: string; label: string; enabled: boolean; available: boolean; models: string[] };
export type Runner = { harness: string; model: string; effort: string };
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** "claude-sonnet-5-5" → "Sonnet 5.5" (other models as they are). */
export const modelLabel = (m: string) => m.replace(/^claude-([a-z]+)-(\d+)-(\d+)$/, (_, f, a, b) => `${f[0].toUpperCase()}${f.slice(1)} ${a}.${b}`);

/**
 * Open an upward panel where it fits. A new chat's composer sits high on a phone, so a tall panel opening up runs off
 * the top: flip it below the toggle when there's more room there, and cap its height so it scrolls instead of clipping.
 */
export function placePanel(toggle: HTMLElement, panel: HTMLElement) {
  const r = toggle.getBoundingClientRect();
  const top = document.querySelector('header.subhead')?.getBoundingClientRect().bottom ?? 0;
  const above = r.top - Math.max(top, 0) - 16, below = innerHeight - r.bottom - 16;
  panel.style.maxHeight = '';
  const down = panel.scrollHeight > above && below > above;
  panel.classList.toggle('bottom-full', !down); panel.classList.toggle('mb-2', !down);
  panel.classList.toggle('top-full', down); panel.classList.toggle('mt-2', down);
  panel.classList.add('overflow-y-auto');
  panel.style.maxHeight = `${Math.max(down ? below : above, 160)}px`;
}

/** First of `prefer` that's in `list`, else the Sonnet, else the first model. */
export const pickModel = (list: string[], ...prefer: string[]) => prefer.find((x) => list.includes(x)) ?? list.find((x) => x.startsWith('claude-sonnet-')) ?? list[0];

/** The model `<option>`s, with `keep` selected. */
export const modelOptions = (list: string[], keep: string) =>
  list.map((x) => `<option value="${x}" ${x === keep ? 'selected' : ''}>${esc(modelLabel(x))}</option>`).join('');

/** The effort `<option>`s, with `keep` selected. `def` null = the model takes no effort, so one empty option. */
export const effortOptions = (def: string | null | undefined, keep: string) =>
  def === null ? '<option value=""></option>' : EFFORTS.map((x) => `<option ${x === keep ? 'selected' : ''}>${x}</option>`).join('');

export function runnerText(r: Runner, harnesses: Harness[], modelEffort: Record<string, string | null>) {
  const label = harnesses.find((h) => h.id === r.harness)?.label ?? r.harness;
  return [label, modelLabel(r.model), modelEffort[r.model] === null ? '' : r.effort].filter(Boolean).join(' · ');
}

/**
 * Mount a picker in `root`. `value` null = the default (shown as "Default · …"). `onChange` gets the new runner,
 * or null when the user picks "Use default". `up`: the composer look (a quiet pill whose panel opens above it, right-aligned).
 */
export function mountPicker(root: HTMLElement, o: {
  harnesses: Harness[]; modelEffort: Record<string, string | null>; value: Runner | null; def: Runner; up?: boolean;
  onChange: (r: Runner | null) => void;
}) {
  const cur = o.value ?? o.def;
  root.classList.add('relative', 'min-w-0');
  root.innerHTML = `
    <button type="button" data-p="toggle" class="${o.up ? 'pick-pill' : 'pick'} max-w-full truncate" aria-expanded="false" title="Harness, model, effort"></button>
    <div data-p="panel" class="absolute ${o.up ? 'bottom-full right-0 mb-2' : 'left-0 top-full mt-2'} z-20 hidden w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-stone-200 bg-white text-xs text-stone-500 shadow-lg dark:border-stone-700 dark:bg-stone-900">
      <div class="hidden"><select data-p="harness"></select><select data-p="model"></select><span data-p="effort-row"><select data-p="effort"></select></span></div>
      <div data-p="list"></div>
      <div class="pl-foot" data-p="foot"><button type="button" data-p="default" class="text-left underline">Use default (${esc(runnerText(o.def, o.harnesses, o.modelEffort))})</button></div>
    </div>`;
  const q = <T extends HTMLElement>(k: string) => root.querySelector<T>(`[data-p="${k}"]`)!;
  const [toggle, panel, h, m, e] = [q('toggle'), q('panel'), q<HTMLSelectElement>('harness'), q<HTMLSelectElement>('model'), q<HTMLSelectElement>('effort')];

  h.innerHTML = o.harnesses.filter((x) => x.enabled).map((x) => `<option value="${x.id}" ${x.available ? '' : 'disabled'}>${esc(x.label)}${x.available ? '' : ' (not installed)'}</option>`).join('');
  h.value = cur.harness;
  const models = () => {
    const list = o.harnesses.find((x) => x.id === h.value)?.models ?? [];
    m.innerHTML = modelOptions(list, pickModel(list, m.value, cur.model));
    effort();
  };
  const effort = () => {
    const def = o.modelEffort[m.value];
    q('effort-row').classList.toggle('hidden', def === null);
    const keep = m.value === cur.model && cur.effort ? cur.effort : def ?? '';
    e.innerHTML = effortOptions(def, keep);
  };
  const pill = () => {
    const r = { harness: h.value, model: m.value, effort: e.value };
    toggle.title = `${o.value ? '' : 'Default · '}${runnerText(r, o.harnesses, o.modelEffort)}: harness, model, effort`;
    // The composer look is chat's model pill: "Sonnet 5.5 High ⌄", with "Default · harness" only on wider screens.
    if (o.up) {
      const effort = o.modelEffort[r.model] === null ? '' : r.effort;
      const mark = harnessMark(r.harness);
      toggle.innerHTML = (o.value ? '' : '<span class="max-sm:hidden">Default · </span>') + (mark ? mark + ' ' : `${esc(o.harnesses.find((x) => x.id === r.harness)?.label ?? r.harness)} · `) + esc(modelLabel(r.model))
        + (effort ? ` <span class="text-stone-400 dark:text-stone-500">${esc(effortWord(effort))}</span>` : '')
        + ' <svg viewBox="0 0 24 24" class="inline size-3.5 align-[-2px] opacity-60" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>';
    } else toggle.textContent = (o.value ? '' : 'Default · ') + runnerText(r, o.harnesses, o.modelEffort) + ' ▾';
    q('foot').classList.toggle('hidden', !o.value);
    drawPickList(q('list'), { harness: h, model: m, effort: e }, o.modelEffort[m.value], (k) => { if (k === 'effort') open(false); });
  };
  models(); pill();

  const open = (on = panel.classList.contains('hidden')) => {
    panel.classList.toggle('hidden', !on);
    if (on) { // keep it on screen: it hangs right-aligned (up) or left-aligned from the pill
      const r = root.getBoundingClientRect();
      panel.style.maxWidth = `${o.up ? r.right - 12 : innerWidth - r.left - 12}px`;
      if (o.up) placePanel(toggle, panel);
      focusPick(q('list'));
    }
    toggle.setAttribute('aria-expanded', String(on));
  };
  toggle.addEventListener('click', () => open());
  document.addEventListener('click', (ev) => { if (!root.contains(ev.target as Node)) open(false); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') open(false); });
  panel.addEventListener('change', (ev) => {
    const k = (ev.target as HTMLElement).dataset.p;
    if (k === 'harness') models();
    if (k === 'model') effort();
    o.value = { harness: h.value, model: m.value, effort: e.value };
    pill();
    o.onChange(o.value);
  });
  q('default').addEventListener('click', () => { open(false); o.onChange(null); });
}

/**
 * A small mark per harness, so the pill can say "which one" without its name (t3code shows a logo there).
 * Simple original glyphs, not the vendors' logos. Unknown ids get none.
 */
const MARKS: Record<string, string> = {
  claude: '<g stroke="#d97757" stroke-width="2.2" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" /></g>',
  copilot: '<g fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="7.5" cy="12" r="4" /><circle cx="16.5" cy="12" r="4" /><path d="M11.5 12h1" /></g>',
  pi: '<path d="M5 7h14M9 7v11M15 7v8a3 3 0 0 0 3 3" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />',
  codex: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z M9 10l2.5 2L9 14M13 14.5h2.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" />',
  agy: '<path d="M4 18 12 5l8 13M8 13h8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" />',
  grok: '<path d="M6 19 18 5M6 5l4.5 5.2M13.5 13.8 18 19" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />',
  opencode: '<path d="M6 4h12v16H6z M10 9h4v7h-4z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />',
};
export const harnessMark = (id: string, cls = 'size-3.5') =>
  MARKS[id] ? `<svg viewBox="0 0 24 24" class="inline shrink-0 align-[-2px] ${cls}" aria-hidden="true">${MARKS[id]}</svg>` : '';

/** "xhigh" → "Extra High", "medium" → "Medium". */
export const effortWord = (x: string) => x === 'xhigh' ? 'Extra High' : x ? x[0].toUpperCase() + x.slice(1) : '';

const CHECK = '<svg viewBox="0 0 24 24" class="size-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L19 7" /></svg>';

/**
 * The list view over three (hidden) selects, like t3code's picker: harness tabs on top, a model list with a check,
 * effort levels beside it (a row of chips on phones). A pick sets its select and fires a bubbling 'change', so the
 * page's own handlers keep doing the work. Redraw it after the selects change. `onPick` gets which list was used.
 */
export function drawPickList(host: HTMLElement, s: { harness: HTMLSelectElement; model: HTMLSelectElement; effort: HTMLSelectElement },
  defEffort: string | null | undefined, onPick?: (kind: 'harness' | 'model' | 'effort') => void) {
  const item = (kind: string, o: HTMLOptionElement, text: string, extra = '') => {
    const on = o.value === s[kind as 'model'].value;
    return `<button type="button" class="pl-item${on ? ' on' : ''}" data-k="${kind}" data-v="${esc(o.value)}" aria-pressed="${on}" ${o.disabled || s[kind as 'model'].disabled ? 'disabled' : ''}><span class="min-w-0 flex-1 truncate">${esc(text)}</span>${extra}${on ? CHECK : ''}</button>`;
  };
  const tabs = [...s.harness.options].map((o) => {
    const on = o.value === s.harness.value;
    return `<button type="button" class="pl-tab${on ? ' on' : ''}" data-k="harness" data-v="${esc(o.value)}" aria-pressed="${on}" ${o.disabled || s.harness.disabled ? 'disabled' : ''} title="${esc(o.text)}">${harnessMark(o.value)} ${esc(o.text.replace(/ \(not installed\)$/, ''))}</button>`;
  }).join('');
  const models = [...s.model.options].map((o) => item('model', o, o.text)).join('');
  const efforts = [...s.effort.options].filter((o) => o.value);
  host.innerHTML = `<div class="pl-tabs">${tabs}</div>
    <div class="pl-body">
      <div class="pl-models" aria-label="Model">${models || '<p class="px-2 py-1.5">No models</p>'}</div>
      ${efforts.length ? `<div class="pl-efforts" aria-label="Effort"><p class="pl-head">Effort</p>${efforts.map((o) => item('effort', o, effortWord(o.value), o.value === defEffort ? '<span class="pl-def">Default</span>' : '')).join('')}</div>` : ''}
    </div>`;
  if (host.dataset.wired) return;
  host.dataset.wired = '1';
  host.addEventListener('click', (ev) => {
    const b = (ev.target as Element).closest<HTMLButtonElement>('button[data-k]');
    if (!b || b.disabled) return;
    ev.stopPropagation(); // the redraw detaches b, and a page's "click outside closes it" check would then close the panel
    const kind = b.dataset.k as 'harness' | 'model' | 'effort';
    if (s[kind].value !== b.dataset.v) { s[kind].value = b.dataset.v!; s[kind].dispatchEvent(new Event('change', { bubbles: true })); }
    if (ev.detail === 0) host.querySelector<HTMLElement>(`[data-k="${kind}"][data-v="${CSS.escape(b.dataset.v!)}"]`)?.focus(); // keyboard pick: keep focus on it after the redraw
    onPick?.(kind);
  });
  // Keys: Up/Down move within a list, Right goes from models to efforts, Left back (on the tabs, Left/Right switch tabs)
  host.addEventListener('keydown', (ev) => {
    const b = (ev.target as Element).closest<HTMLButtonElement>('button[data-k]');
    if (!b || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(ev.key)) return;
    const k = b.dataset.k!;
    const list = (kind: string) => [...host.querySelectorAll<HTMLButtonElement>(`button[data-k="${kind}"]:not(:disabled)`)];
    const picked = (kind: string) => host.querySelector<HTMLElement>(`button[data-k="${kind}"].on`) ?? list(kind)[0];
    let to: HTMLElement | undefined;
    const step = (d: number) => { const l = list(k); to = l[(l.indexOf(b) + d + l.length) % l.length]; };
    if (k === 'harness') { if (ev.key === 'ArrowLeft') step(-1); else if (ev.key === 'ArrowRight') step(1); else if (ev.key === 'ArrowDown') to = picked('model'); }
    else if (ev.key === 'ArrowUp') { if (k === 'model' && list(k).indexOf(b) === 0) to = picked('harness'); else step(-1); }
    else if (ev.key === 'ArrowDown') step(1);
    else if (ev.key === 'ArrowRight' && k === 'model') to = picked('effort');
    else if (ev.key === 'ArrowLeft' && k === 'effort') to = picked('model');
    if (to) { ev.preventDefault(); to.focus(); }
  });
}

/** Put focus on the chosen model, so the keys work as soon as the panel opens. */
export const focusPick = (host: HTMLElement) => host.querySelector<HTMLElement>('button[data-k="model"].on, button[data-k="model"]')?.focus();
