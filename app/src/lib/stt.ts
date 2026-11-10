import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { KOJI_HOME, STATE_DIR } from './paths';

// Voice typing: local speech-to-text with NVIDIA Parakeet TDT 0.6B v3 via sherpa-onnx, on the CPU.
// The model lives in state/models/ (node app/voice-model.mjs to get it, "remove" to drop it).
// Loaded on first use and kept in memory (~1 GB) until the app restarts.
const MODEL_DIR = path.join(STATE_DIR, 'models', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8');
export const SAMPLE_RATE = 16000;

export const sttReady = () => fs.existsSync(path.join(MODEL_DIR, 'tokens.txt'));

let recognizer: Promise<any> | null = null;

function load() {
  // createRequire keeps the native addon out of the Vite bundle.
  const sherpa = createRequire(import.meta.url)('sherpa-onnx-node');
  const m = (f: string) => path.join(MODEL_DIR, f);
  return sherpa.OfflineRecognizer.createAsync({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: m('encoder.int8.onnx'), decoder: m('decoder.int8.onnx'), joiner: m('joiner.int8.onnx') },
      tokens: m('tokens.txt'),
      modelType: 'nemo_transducer',
      numThreads: 4,
      provider: 'cpu',
      debug: 0,
    },
  });
}

// brain/voice-words.txt: "Word" fixes its casing; "Word <- heard, heard" also replaces what the mic typed instead.
// Read on every call so edits apply without a restart. (Parakeet's own hotword biasing tested weak and sometimes
// broke nearby words, so this is a plain find-and-replace after transcription.)
const WORDS_FILE = path.join(KOJI_HOME, 'brain', 'voice-words.txt');
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');

export function applyVoiceWords(text: string): string {
  let lines: string[];
  try { lines = fs.readFileSync(WORDS_FILE, 'utf8').split(/\r?\n/); } catch { return text; }
  const map = new Map<string, string>();
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const [word, heard = ''] = line.split('<-').map((s) => s.trim());
    for (const h of [word, ...heard.split(',').map((s) => s.trim())]) if (h) map.set(norm(h), word);
  }
  if (!map.size) return text;
  const keys = [...map.keys()].sort((a, b) => b.length - a.length);
  const re = new RegExp(`(?<![\\w-])(?:${keys.map(escape).join('|')})(?![\\w-])`, 'gi');
  return text.replace(re, (m, at: number) => {
    const word = map.get(norm(m))!;
    // A casing-only fix at the start of a sentence keeps the capital ("Heartbeat ran", not "heartbeat ran").
    if (norm(m) === norm(word) && /^\s*$|[.!?]\s+$/.test(text.slice(0, at))) return m;
    return word;
  });
}

/** Transcribe mono 16 kHz float samples. */
export async function transcribe(samples: Float32Array): Promise<string> {
  recognizer ??= load().catch((e: unknown) => { recognizer = null; throw e; });
  const r = await recognizer;
  const stream = r.createStream();
  stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples });
  const result = await r.decodeAsync(stream);
  return applyVoiceWords(String(result.text ?? '').trim());
}
