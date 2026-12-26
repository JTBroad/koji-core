import type { APIRoute } from 'astro';
import { cancelVoiceSetup, PARTS, startVoiceSetup, voiceSetup, type Part } from '../../lib/voice-setup';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

// GET: which voice parts are installed, what's missing, and how a running install is going.
export const GET: APIRoute = async () => json(await voiceSetup());

// POST { action: install | remove | cancel, parts? }: parts are `ears` and `voice`; both when left out.
export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  if (b.action === 'cancel') { cancelVoiceSetup(); return json({ ok: true }); }
  if (b.action !== 'install' && b.action !== 'remove') return json({ error: 'Unknown action.' }, 400);
  const parts: Part[] = b.parts === undefined ? PARTS : PARTS.filter((p) => Array.isArray(b.parts) && b.parts.includes(p));
  if (!parts.length) return json({ error: 'Nothing picked.' }, 400);
  const no = startVoiceSetup(b.action, parts);
  return no ? json({ error: no }, 409) : json({ ok: true });
};
