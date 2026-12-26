import type { APIRoute } from 'astro';
import { getControl, setControl, type Control } from '../../lib/control';
import { agentName } from '../../lib/identity';
import { SPEEDS } from '../../lib/stretch';
import { mySpeed, myVoice, sayWav, voices, warmVoice } from '../../lib/tts';

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

/** How this mic mishears the name (taught in Setup). They belong to one name, so a renamed agent starts clean. */
const heardAs = () => { const h = getControl().nameHeard; return h?.name === agentName() && Array.isArray(h.as) ? h.as : []; };

// GET: which voices are installed (none: the page hides voice mode). ?warm: load the voice now, someone is about to listen.
export const GET: APIRoute = ({ url }) => {
  if (url.searchParams.has('warm')) warmVoice();
  return json({ voice: myVoice(), speed: mySpeed(), voices: voices(), heardAs: heardAs() });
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

// PUT { voice?, speed?, heardAs? }: how Koji sounds, and what else counts as its name, from now on, on every device.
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
  if (b.heardAs !== undefined) {
    if (!Array.isArray(b.heardAs) || b.heardAs.length > 20 || !b.heardAs.every((x: unknown) => typeof x === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ]{0,29}$/u.test(x))) return json({ error: 'Those spellings can’t be saved.' }, 400);
    set.nameHeard = { name: agentName(), as: [...new Set<string>(b.heardAs)] };
  }
  setControl(set);
  return json({ ok: true });
};
