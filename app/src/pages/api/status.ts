import type { APIRoute } from 'astro';
import { statusSnapshot } from '../../lib/status';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(statusSnapshot()), { headers: { 'content-type': 'application/json' } });
