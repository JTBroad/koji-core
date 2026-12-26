// Small helpers shared by the app's pages.

/** The agent's name (brain/soul.md), set by the layout on every page. */
export const AGENT: string = (window as any).AGENT_NAME ?? 'Koji';

export const $ = (id: string) => document.getElementById(id)!;

export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Short durations everywhere: "5m", "3h", "2d". */
const short = (min: number) => (min < 60 ? `${Math.round(min)}m` : min < 2880 ? `${Math.round(min / 60)}h` : `${Math.round(min / 1440)}d`);

/** "5m ago", "in 3h", "now", "never". */
export function when(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const diff = (new Date(iso).getTime() - Date.now()) / 60000;
  if (Math.abs(diff) < 1) return 'now';
  return diff < 0 ? `${short(-diff)} ago` : `in ${short(diff)}`;
}

/** Age for list rows: "now", "5m", "2h", "3d". Date-only values ("2026-10-05") give "today" or "3d". */
export function ago(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso + 'T00:00').getTime()) / 86400000);
    return days <= 0 ? 'today' : `${days}d`;
  }
  const m = (Date.now() - new Date(iso).getTime()) / 60000;
  return m < 1 ? 'now' : short(m);
}

/** One status vocabulary for every page: working (grey, pulsing dot), done (green), failed (red),
 *  waiting (amber), muted (grey). Classes live in global.css. */
export type Tone = 'working' | 'done' | 'failed' | 'waiting' | 'muted';
export const pill = (tone: Tone, text: string) =>
  `<span class="pill pill-${tone}">${tone === 'working' ? '<span class="animate-pulse">●</span>' : ''}${esc(text)}</span>`;

/** A harness's capabilities (harnesses/index.ts Caps) as one quiet line; missing ones are amber. */
export type Caps = { dollarCap: boolean; allowlist: boolean; web: boolean; resume: boolean; images: boolean; limits: string | null; fork?: boolean };
export function capBadges(c?: Caps): string {
  if (!c) return '';
  const b = (ok: boolean, yes: string, no: string, tip: string) =>
    `<span title="${esc(tip)}" class="${ok ? '' : 'text-amber-700 dark:text-amber-400'}">${yes && ok ? yes : no}</span>`;
  return `<span>${[
    b(c.dollarCap, '$ cap', 'no $ cap', 'Enforces the per-run dollar limit itself. Without it, only the time limit bounds a run.'),
    b(c.allowlist, 'allowlist', 'full tools', 'Only allowlisted commands run. "Full tools" means no command allowlist (Codex is still sandboxed to this folder).'),
    b(c.web, 'web', 'no web', 'Can look things up on the web.'),
    b(c.resume, 'resumes', 'no resume', 'A chat continues the same harness session across messages.'),
    b(c.images, 'images', 'path only', 'Photos sent in chat are read natively. Without it, an attached file reaches the harness as a path only.'),
    b(!!c.limits, 'usage bars', 'no usage bars', 'Subscription usage shows on the Status page.'),
  ].join(' · ')}</span>`;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** Brief confirmation at the bottom of the screen. Needs <div id="toast"> (in Layout).
 *  With an action (e.g. Undo) it gets a button and stays a bit longer (`ms` to say how long). */
export function toast(msg: string, action?: { label: string; run: () => void }, ms = action ? 5000 : 2500) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('pointer-events-none', !action);
  if (action) {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: action.label, className: 'ml-3 font-semibold text-amber-400 dark:text-amber-600' });
    b.addEventListener('click', () => { t.classList.add('opacity-0', 'translate-y-4', 'pointer-events-none'); action.run(); });
    t.append(b);
  }
  t.classList.remove('opacity-0', 'translate-y-4');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('opacity-0', 'translate-y-4', 'pointer-events-none'), ms);
}

/** Red banner at the top. Needs <p id="error"> (in Layout). */
export function showError(msg: string) {
  const e = $('error');
  e.textContent = msg;
  e.classList.remove('hidden');
  setTimeout(() => e.classList.add('hidden'), 5000);
}

/** POST JSON; shows the error banner on failure. Returns true on success. */
export async function postJson(url: string, body: object): Promise<boolean> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.status === 401) {
    location.href = '/login';
    return false;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) showError(j.error ?? `Error ${r.status}`);
  return r.ok;
}

/**
 * Live updates from the engine. The stream is closed when you leave the page and reopened if you come back with
 * Back: a left page kept its stream for a minute, and over plain http a browser allows 6 connections per site,
 * so the 7th quick page open hung for about a minute.
 */
export function onChange(fn: () => void) {
  const listeners: [string, (e: MessageEvent) => void][] = [];
  let es: EventSource;
  const open = () => {
    es = new EventSource('/api/events');
    for (const [event, cb] of listeners) es.addEventListener(event, cb);
  };
  const live = {
    addEventListener(event: string, cb: (e: MessageEvent) => void) {
      listeners.push([event, cb]);
      es?.addEventListener(event, cb);
    },
  };
  live.addEventListener('change', fn);
  live.addEventListener('open', fn); // also after reconnecting, e.g. when the app restarts
  open();
  addEventListener('pagehide', () => es.close());
  addEventListener('pageshow', (e) => { if (e.persisted) open(); });
  return live;
}
