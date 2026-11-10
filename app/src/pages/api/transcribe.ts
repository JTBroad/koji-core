import type { APIRoute } from 'astro';
import { sttReady, transcribe, SAMPLE_RATE } from '../../lib/stt';

const MAX_SECONDS = 300;

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

// GET: is voice typing available? The chat page hides the mic when it isn't.
export const GET: APIRoute = () => json({ ready: sttReady() });

// POST raw little-endian Float32 samples, mono 16 kHz (the page resamples). Returns { text }.
export const POST: APIRoute = async ({ request }) => {
  if (!sttReady()) return json({ error: 'Voice model not installed. Run: node app/voice-model.mjs' }, 503);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength % 4) return json({ error: 'Expected Float32 audio.' }, 400);
  if (buf.byteLength > MAX_SECONDS * SAMPLE_RATE * 4) return json({ error: `Recording is over ${MAX_SECONDS / 60} minutes.` }, 413);
  try {
    return json({ text: await transcribe(new Float32Array(buf)) });
  } catch (e) {
    return json({ error: `Transcription failed: ${(e as Error).message}` }, 500);
  }
};
