import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { STATE_DIR } from './paths';

// Hands-free voice mode: two small models on this computer say whether a clip has a voice in it (Silero VAD) and whether the
// speaker is done or only pausing (Smart Turn v3.2). Files: state/models/turn/ (node app/voice-model.mjs gets them).
const DIR = path.join(STATE_DIR, 'models', 'turn'), RATE = 16000, LAST = 8 * RATE; // Smart Turn looks at the last 8 seconds
export const turnReady = () => ['smart-turn.onnx', 'silero-vad.onnx'].every((f) => fs.existsSync(path.join(DIR, f)));

// createRequire keeps the native addons out of the Vite bundle.
const need = createRequire(import.meta.url);

/** Seconds of voice in mono 16 kHz samples. Noise, typing and music mostly count as 0. */
export function voiceSeconds(x: Float32Array): number {
  const { Vad } = need('sherpa-onnx-node');
  const vad = new Vad({ sileroVad: { model: path.join(DIR, 'silero-vad.onnx'), threshold: 0.5, minSpeechDuration: 0.1, minSilenceDuration: 0.1, windowSize: 512, maxSpeechDuration: 30 }, sampleRate: RATE, numThreads: 1, provider: 'cpu', debug: 0 }, x.length / RATE + 1);
  for (let i = 0; i + 512 <= x.length; i += 512) vad.acceptWaveform(x.subarray(i, i + 512));
  vad.flush();
  let n = 0;
  for (; !vad.isEmpty(); vad.pop()) n += vad.front(false).samples.length;
  return n / RATE;
}

// The sound picture Smart Turn reads: 80 mel bands by 800 steps of 10 ms, the same as Whisper's.
const N = 400, HOP = 160, BINS = 201, BANDS = 80, STEPS = 800;
const COS = Float64Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * i) / N)), SIN = Float64Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N));
/** Fourier transform of every `step`-th sample: halves while it can (400 to 25), then the plain sum. */
function fft(x: Float64Array, from: number, step: number, n: number): [Float64Array, Float64Array] {
  const re = new Float64Array(n), im = new Float64Array(n);
  if (n % 2) {
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) { const w = (k * i * step) % N, v = x[from + i * step]; re[k] += v * COS[w]; im[k] -= v * SIN[w]; }
    return [re, im];
  }
  const h = n / 2, [ar, ai] = fft(x, from, step * 2, h), [br, bi] = fft(x, from + step, step * 2, h);
  for (let k = 0; k < h; k++) {
    const c = COS[k * step], s = SIN[k * step], r = br[k] * c + bi[k] * s, m = bi[k] * c - br[k] * s;
    re[k] = ar[k] + r; im[k] = ai[k] + m; re[k + h] = ar[k] - r; im[k + h] = ai[k] - m;
  }
  return [re, im];
}
const LIN = 200 / 3, toMel = (f: number) => (f < 1000 ? f / LIN : 15 + Math.log(f / 1000) * (27 / Math.log(6.4))), toHz = (m: number) => (m < 15 ? m * LIN : 1000 * Math.exp((m - 15) * (Math.log(6.4) / 27)));
const EDGES = Array.from({ length: BANDS + 2 }, (_, i) => toHz((toMel(8000) * i) / (BANDS + 1)));
const FILTERS = Array.from({ length: BANDS }, (_, b) => { const [lo, mid, hi] = EDGES.slice(b, b + 3); return Float64Array.from({ length: BINS }, (_, k) => { const f = (k * RATE) / N; return Math.max(0, Math.min((f - lo) / (mid - lo), (hi - f) / (hi - mid))) * (2 / (hi - lo)); }); });
export function melPicture(x: Float32Array): Float32Array {
  const out = new Float32Array(BANDS * STEPS), frame = new Float64Array(N), last = x.length - 1;
  let top = -Infinity;
  for (let t = 0; t < STEPS; t++) {
    for (let i = 0; i < N; i++) { let j = Math.abs(t * HOP + i - N / 2); if (j > last) j = 2 * last - j; frame[i] = x[j] * (0.5 - 0.5 * COS[i]); }
    const [re, im] = fft(frame, 0, 1, N);
    for (let b = 0; b < BANDS; b++) {
      let e = 0;
      for (let k = 0; k < BINS; k++) if (FILTERS[b][k]) e += FILTERS[b][k] * (re[k] ** 2 + im[k] ** 2);
      top = Math.max(top, (out[b * STEPS + t] = Math.log10(Math.max(e, 1e-10))));
    }
  }
  return out.map((v) => (Math.max(v, top - 8) + 4) / 4);
}

let smart: Promise<(mel: Float32Array) => Promise<number>> | null = null;
async function load() {
  // The wasm build on purpose: onnxruntime-node and sherpa-onnx bring different copies of the same DLL, and Windows loads only one.
  const ort = need('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  const s = await ort.InferenceSession.create(fs.readFileSync(path.join(DIR, 'smart-turn.onnx')), { executionProviders: ['wasm'] });
  return async (mel: Float32Array) => Number((await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', mel, [1, BANDS, STEPS]) }))[s.outputNames[0]].data[0]);
}

/** How sure it is that the speaker is done, 0 to 1. */
export async function doneTalking(x: Float32Array): Promise<number> {
  smart ??= load().catch((e: unknown) => { smart = null; throw e; });
  const ask = await smart;
  // The end of the clip, quiet in front if it's short, evened out in loudness: how the model was trained
  const y = new Float32Array(LAST), tail = x.subarray(Math.max(0, x.length - LAST));
  y.set(tail, LAST - tail.length);
  let mean = 0, v = 0;
  for (const s of y) mean += s / LAST;
  for (const s of y) v += (s - mean) ** 2 / LAST;
  const sd = Math.sqrt(v + 1e-7);
  for (let i = 0; i < LAST; i++) y[i] = (y[i] - mean) / sd;
  return ask(melPicture(y));
}
/** Load ahead of the first question, so it isn't late. */
export const warmTurn = () => { if (turnReady()) void doneTalking(new Float32Array(RATE)).catch(() => {}); };
