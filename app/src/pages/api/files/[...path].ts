import type { APIRoute } from 'astro';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { list, resolve, typeOf, roots, missingRoots } from '../../../lib/files';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

// GET /api/files/<root>/<path>: a folder returns its listing as JSON; a file streams from one of the roots in lib/files.ts. Supports Range
// requests, which audio and video need for seeking (and Android for playing at all).
export const GET: APIRoute = ({ url, request }) => {
  let rel = '';
  try { rel = url.pathname.replace(/^\/api\/files\/?/, '').split('/').map(decodeURIComponent).join('/'); } catch { return json({ error: 'Bad path.' }, 400); }
  if (!rel) return json({ entries: Object.entries(roots()).map(([name, r]) => ({ name, label: r.label, kind: 'dir', size: 0, modified: '' })), missing: missingRoots() });
  const abs = resolve(rel);
  const st = abs ? fs.statSync(abs) : null;
  if (abs && st?.isDirectory()) return json({ entries: list(abs) });
  if (!abs || !st?.isFile()) return new Response('No such file.', { status: 404 });

  const [kind, type] = typeOf(abs);
  const headers: Record<string, string> = {
    'content-type': type,
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    'cache-control': 'private, max-age=3600',
  };
  // Anything we don't know how to show is a download, never rendered as a page on the app's origin.
  if (kind === 'other') headers['content-disposition'] = 'attachment';
  if (kind === 'text') headers['content-security-policy'] = 'sandbox';

  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  let start = 0;
  let end = st.size - 1;
  if (m) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); }
    else if (m[2]) start = Math.max(0, st.size - Number(m[2])); // "bytes=-500": the last 500 bytes
    if (start > end || start >= st.size) {
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } });
    }
    headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['content-length'] = String(end - start + 1);
  const body = Readable.toWeb(fs.createReadStream(abs, { start, end })) as ReadableStream;
  return new Response(body, { status: m ? 206 : 200, headers });
};
