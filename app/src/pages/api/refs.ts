import type { APIRoute } from 'astro';
import { listChats, ARCHIVE_DIR } from '../../lib/chats';
import { listNotes, listPages } from '../../lib/memory';
import path from 'node:path';
import { KOJI_HOME } from '../../lib/paths';

// What the composer's "@" can point at: recent chats, memory notes, pages. Returns repo-relative paths only.
export const GET: APIRoute = ({ url }) => {
  const q = (url.searchParams.get('q') ?? '').toLowerCase().trim();
  const rel = (p: string) => path.relative(KOJI_HOME, p).split(path.sep).join('/');
  const all = [
    ...listNotes().filter((n) => !n.section).map((n) => ({ kind: 'note', label: n.title, path: n.path, hay: `${n.slug} ${n.title} ${n.tags.join(' ')}` })),
    ...listPages().map((p) => ({ kind: 'page', label: p.title, path: p.path, hay: `${p.slug} ${p.title}` })),
    ...listChats()
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .map((c) => ({ kind: 'chat', label: c.title || c.id, path: rel(path.join(ARCHIVE_DIR, c.created.slice(0, 7), `${c.id}.jsonl`)), hay: c.title ?? '' })),
  ];
  const words = q.split(/\s+/).filter(Boolean);
  const hits = all.filter((r) => words.every((w) => `${r.hay} ${r.path}`.toLowerCase().includes(w)));
  // No query: recent chats first, then a few notes.
  const out = q ? hits : [...hits.filter((r) => r.kind === 'chat').slice(0, 5), ...hits.filter((r) => r.kind !== 'chat').slice(0, 5)];
  return new Response(JSON.stringify({ refs: out.slice(0, 8).map(({ kind, label, path }) => ({ kind, label, path })) }), { headers: { 'content-type': 'application/json' } });
};
