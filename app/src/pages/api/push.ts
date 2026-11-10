import type { APIRoute } from 'astro';
import { publicKey, subscriptionCount, addSubscription, removeSubscription, notify } from '../../lib/push';
import { agentName } from '../../lib/identity';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export const GET: APIRoute = () => json({ publicKey: publicKey(), devices: subscriptionCount() });

export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  if (b.action === 'subscribe') {
    const s = b.subscription;
    if (typeof s?.endpoint !== 'string' || !s.endpoint.startsWith('https://') || typeof s.keys?.p256dh !== 'string' || typeof s.keys?.auth !== 'string') {
      return json({ error: 'Not a valid push subscription.' }, 400);
    }
    addSubscription({ endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } });
    return json({ ok: true, devices: subscriptionCount() });
  }
  if (b.action === 'unsubscribe') {
    removeSubscription(String(b.endpoint ?? ''));
    return json({ ok: true, devices: subscriptionCount() });
  }
  if (b.action === 'test') {
    const sent = await notify(`${agentName()} test`, 'Notifications are working.', '/');
    return sent ? json({ ok: true, sent }) : json({ error: 'No device received it. Turn notifications on from the phone first.' }, 502);
  }
  return json({ error: 'Unknown action.' }, 400);
};
