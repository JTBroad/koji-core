import type { APIRoute } from 'astro';
import { search } from '../../lib/memory';

// The Memory tab's search-as-you-type: GET ?q=… gives the hits (notes, daily.md, pages). Read-only.
export const GET: APIRoute = ({ url }) => {
  const q = (url.searchParams.get('q') ?? '').slice(0, 200);
  return new Response(JSON.stringify({ q, hits: search(q).slice(0, 60) }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
};
