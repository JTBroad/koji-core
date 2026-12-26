import type { APIRoute } from 'astro';
import { doorFile, doorStatus, setDoor, setDoorReply, newToken, setWebhook } from '../../lib/door';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

// The Grok Bot door (lib/door.ts): status, on/off, its key, and the bot's webhook. Behind the app's login like every /api route.
export const GET: APIRoute = () => json(doorStatus());

export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  if (b.action === 'on' || b.action === 'off') { await setDoor(b.action === 'on'); return json(doorStatus()); }
  if (b.action === 'reply-on' || b.action === 'reply-off') { setDoorReply(b.action === 'reply-on'); return json(doorStatus()); }
  if (b.action === 'key') return json({ key: doorFile().token }); // POST, so it never sits in a URL or a cache
  if (b.action === 'new-key') { newToken(); return json({ key: doorFile().token }); }
  if (b.action === 'webhook') {
    const err = setWebhook(String(b.url ?? '').trim(), String(b.key ?? '').trim());
    return err ? json({ error: err }, 400) : json(doorStatus());
  }
  return json({ error: 'unknown action' }, 400);
};
