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
    <div data-p="panel" class="absolute ${o.up ? 'bottom-full right-0 mb-2' : 'left-0 top-full mt-2'} z-20 hidden w-64 max-w-[calc(100vw-3rem)] space-y-2 rounded-2xl border border-stone-200 bg-white p-3 text-xs text-stone-500 shadow-lg dark:border-stone-700 dark:bg-stone-900">
      <label class="block">Harness<select data-p="harness" class="pick mt-1 block w-full"></select></label>
      <label class="block">Model<select data-p="model" class="pick mt-1 block w-full"></select></label>
      <label data-p="effort-row" class="block">Effort<select data-p="effort" class="pick mt-1 block w-full"></select></label>
      <button type="button" data-p="default" class="w-full pt-1 text-left underline">Use default (${esc(runnerText(o.def, o.harnesses, o.modelEffort))})</button>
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
      const where = (o.value ? '' : 'Default · ') + (o.harnesses.find((x) => x.id === r.harness)?.label ?? r.harness);
      const effort = o.modelEffort[r.model] === null ? '' : r.effort;
      toggle.innerHTML = `<span class="max-sm:hidden">${esc(where)} · </span>${esc(modelLabel(r.model))}`
        + (effort ? ` <span class="text-stone-400 dark:text-stone-500">${esc(effort[0].toUpperCase() + effort.slice(1))}</span>` : '')
        + ' <svg viewBox="0 0 24 24" class="inline size-3.5 align-[-2px] opacity-60" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>';
    } else toggle.textContent = (o.value ? '' : 'Default · ') + runnerText(r, o.harnesses, o.modelEffort) + ' ▾';
    q('default').classList.toggle('hidden', !o.value);
  };
  models(); pill();

  const open = (on = panel.classList.contains('hidden')) => { panel.classList.toggle('hidden', !on); if (on && o.up) placePanel(toggle, panel); toggle.setAttribute('aria-expanded', String(on)); };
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
