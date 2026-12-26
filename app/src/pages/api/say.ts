import type { APIRoute } from 'astro';
import { setControl, type Control } from '../../lib/control';
import { SPEEDS } from '../../lib/stretch';
import { mySpeed, myVoice, sayWav, voices, warmVoice } from '../../lib/tts';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

// GET: which voices are installed (none: the page hides voice mode). ?warm: load the voice now, someone is about to listen.
export const GET: APIRoute = ({ url }) => {
  if (url.searchParams.has('warm')) warmVoice();
  return json({ voice: myVoice(), speed: mySpeed(), voices: voices() });
};

// POST { text, voice? }: one line as a WAV.
export const POST: APIRoute = async ({ request }) => {
  if (!voices().length) return json({ error: 'No voice installed. Run: node app/voice-out.mjs' }, 503);
  const b = await request.json().catch(() => ({}));
  const text = String(b.text ?? '').trim().slice(0, 1000);
  if (!text) return json({ error: 'Nothing to say.' }, 400);
  try { return new Response(new Uint8Array(await sayWav(text, b.voice ? String(b.voice) : undefined)), { headers: { 'content-type': 'audio/wav' } }); }
  catch (e) { return json({ error: `The voice failed: ${(e as Error).message}` }, 500); }
};

// PUT { voice?, speed? }: how Koji sounds from now on, on every device.
export const PUT: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  const set: Partial<Control> = {};
  if (b.voice !== undefined) {
    if (!voices().some((v) => v.name === b.voice)) return json({ error: 'That voice is not installed.' }, 400);
    set.voice = b.voice;
  }
  if (b.speed !== undefined) {
    if (!SPEEDS.includes(b.speed)) return json({ error: `Pick a speed from ${SPEEDS.join(', ')}.` }, 400);
    set.voiceSpeed = b.speed;
  }
  setControl(set);
  return json({ ok: true });
};
