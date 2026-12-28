import type { APIRoute } from 'astro';
import { readPage } from '../../lib/memory';
import { signPage } from '../../lib/signed';

// `koji.send(text)` for every page: a poll or form can hand the reader's answer to chat. Inline in a chat card it
// posts to the parent, which puts the text in the composer (the reader still presses Send). Opened full, it opens a
// new chat with the text as a draft. Inline, it also reports the page's height so the card fits it instead of clipping.
const HELPER = `<script>window.koji={send(t){t=String(t).slice(0,4000);if(parent!==window)parent.postMessage({koji:'send',text:t},'*');else window.open(new URL('/chat',location.href).href+'#draft='+encodeURIComponent(t),'_blank')}};if(parent!==window)addEventListener('load',()=>{const h=()=>parent.postMessage({koji:'height',h:document.documentElement.scrollHeight},'*');h();new ResizeObserver(h).observe(document.body)})</script>`;

// Serves pages/<slug>.html full-screen, at /pages/<slug> or /pages/<slug>.html (popups may escape the sandbox so "Send to Koji" can open /send). Pages have their own inline scripts, so they run
// sandboxed: an opaque origin with no access to the app's cookies or API (which can launch agents).
export const GET: APIRoute = ({ params }) => {
  const raw = readPage((params.slug ?? '').replace(/\.html$/, ''));
  if (raw === null) return new Response('No such page.', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const html = signPage(raw); // media from /api/files plays without the login cookie the sandbox can't send
  const at = /<head[^>]*>/i.exec(html) ?? /<!doctype[^>]*>/i.exec(html);
  const end = at ? at.index + at[0].length : 0;
  return new Response(html.slice(0, end) + HELPER + html.slice(end), {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': 'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals',
      'cache-control': 'no-store',
    },
  });
};
