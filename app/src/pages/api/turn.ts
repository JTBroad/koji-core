import type { APIRoute } from 'astro';
import { SAMPLE_RATE, sttReady, transcribe } from '../../lib/stt';
import { doneTalking, turnReady, voiceSeconds, warmTurn } from '../../lib/turn';

// Hands-free voice mode asks here about the clip the page just heard. Nothing is stored.
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

// GET: is hands-free installed? ?warm: load the models now, someone is about to talk.
export const GET: APIRoute = ({ url }) => {
  const ready = turnReady() && sttReady();
  if (ready && url.searchParams.has('warm')) { warmTurn(); void transcribe(new Float32Array(SAMPLE_RATE)).catch(() => {}); }
  return json({ ready });
};

// POST mono 16 kHz Float32 samples, 15 seconds at most. ?voice: only whether someone is talking.
// Returns { voice: seconds of voice, done: 0 to 1, how sure it is that the speaker is finished }.
export const POST: APIRoute = async ({ request, url }) => {
  if (!turnReady()) return json({ error: 'Hands-free is not installed. Run: node app/voice-model.mjs' }, 503);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength % 4 || buf.byteLength > 15 * SAMPLE_RATE * 4) return json({ error: 'Expected up to 15 seconds of Float32 audio.' }, 400);
  try {
    const x = new Float32Array(buf), voice = voiceSeconds(x);
    return json({ voice, done: voice && !url.searchParams.has('voice') ? await doneTalking(x) : 0 });
  } catch (e) { return json({ error: `Listening failed: ${(e as Error).message}` }, 500); }
};
