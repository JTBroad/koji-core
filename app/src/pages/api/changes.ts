import type { APIRoute } from 'astro';
import { selfCommits } from '../../lib/git';

// The Status page's "What changed" card: Koji's recent self-commits. Read-only; the undo line is shown, never run.
export const GET: APIRoute = ({ url }) => {
  const limit = Math.min(30, Math.max(1, Number(url.searchParams.get('limit')) || 10));
  return new Response(JSON.stringify({ commits: selfCommits(7, limit) }), { headers: { 'content-type': 'application/json' } });
};
