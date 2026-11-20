import type { APIRoute } from 'astro';
import { agentName } from '../lib/identity';

// The install name follows the agent's own name (brain/soul.md), so each copy installs as itself.
export const GET: APIRoute = () => {
  const name = agentName();
  return new Response(JSON.stringify({
    name,
    short_name: name,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#000000',
    theme_color: '#000000',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }, null, 2), { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' } });
};
