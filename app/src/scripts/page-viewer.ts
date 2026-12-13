// The full-screen page viewer, shared by chat and Memory: pages/<slug>.html in a frame, zoomed 50-200%.
// Same sandbox as chat's inline cards (`allow-scripts` only: opaque origin, no cookies, no /api, no popups, no top
// navigation; proved by app/frame-escape-test.mjs). The frame always lays out at the container's width; zoom just
// scales it, so a phone can read a mockup at 200% without pinching and scroll around it. Built on first open.
let box: HTMLElement | null = null;
let zoom = 1;
// A page's koji.send(text) closes the viewer and hands the text over: chat puts it in the composer (setViewerSend);
// elsewhere (Memory) it opens chat with the text as a draft.
let onSend: ((text: string) => void) | null = null;
export const setViewerSend = (fn: (text: string) => void) => { onSend = fn; };
const q = (id: string) => box!.querySelector<HTMLElement>(`[data-v="${id}"]`)!;
const btn = 'rounded px-2 py-1 hover:bg-stone-200 dark:hover:bg-stone-800';

function setZoom(z: number) {
  zoom = Math.min(2, Math.max(0.5, Math.round(z * 100) / 100));
  q('reset').textContent = Math.round(zoom * 100) + '%';
  const w = q('scroll').firstElementChild as HTMLElement | null;
  const f = w?.firstElementChild as HTMLElement | null;
  if (!w || !f) return;
  w.style.width = w.style.height = zoom * 100 + '%';
  f.style.width = f.style.height = 100 / zoom + '%';
  f.style.transform = `scale(${zoom})`;
}

export const viewerOpen = () => !!box && !box.classList.contains('hidden');

export function closePageViewer() {
  if (!viewerOpen()) return;
  box!.classList.replace('flex', 'hidden');
  q('scroll').innerHTML = '';
}

export function openPageViewer(slug: string) {
  if (!/^[a-z0-9-]+$/.test(slug)) return;
  if (!box) {
    box = document.createElement('div');
    box.className = 'fixed inset-0 z-50 hidden flex-col bg-stone-50 dark:bg-stone-950';
    box.setAttribute('role', 'dialog');
    box.innerHTML = `<div class="flex items-center gap-2 border-b border-stone-200 px-3 py-2 text-sm dark:border-stone-800">
        <span data-v="title" class="min-w-0 flex-1 truncate text-xs text-stone-500"></span>
        <button type="button" data-v="out" class="${btn}" aria-label="Zoom out">−</button>
        <button type="button" data-v="reset" class="w-12 rounded px-1 py-1 text-center tabular-nums hover:bg-stone-200 dark:hover:bg-stone-800" title="Reset to 100%">100%</button>
        <button type="button" data-v="in" class="${btn}" aria-label="Zoom in">+</button>
        <a data-v="tab" class="${btn} [&>svg]:size-4" target="_blank" rel="noopener" title="Open in a new tab" aria-label="Open in a new tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5" /></svg></a>
        <button type="button" data-v="close" class="${btn}">Close</button>
      </div>
      <div data-v="scroll" class="relative flex-1 overflow-auto"></div>`;
    document.body.append(box);
    q('in').addEventListener('click', () => setZoom(zoom + 0.25));
    q('out').addEventListener('click', () => setZoom(zoom - 0.25));
    q('reset').addEventListener('click', () => setZoom(1));
    q('close').addEventListener('click', closePageViewer);
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && viewerOpen()) closePageViewer(); });
    addEventListener('message', (e) => {
      const f = box?.querySelector('iframe');
      if (!f || e.source !== f.contentWindow || e.data?.koji !== 'send' || typeof e.data.text !== 'string') return;
      const text = e.data.text.slice(0, 4000);
      closePageViewer();
      if (onSend) onSend(text);
      else location.href = '/chat#draft=' + encodeURIComponent(text);
    });
  }
  q('title').textContent = `pages/${slug}.html`;
  q('tab').setAttribute('href', `/pages/${slug}`);
  q('scroll').innerHTML = `<div class="relative"><iframe src="/pages/${slug}" sandbox="allow-scripts" referrerpolicy="no-referrer" title="pages/${slug}.html" class="absolute left-0 top-0 border-0" style="transform-origin:0 0"></iframe></div>`;
  box.classList.replace('hidden', 'flex');
  setZoom(1);
}
