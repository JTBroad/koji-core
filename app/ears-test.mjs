// Checks the open mic of hands-free voice mode (src/scripts/ears.ts) on a slow or shaky connection: nothing said may get lost.
// No browser: a made-up mic plays bursts of sound (one burst = one word) and a made-up server counts them. Run: node app/ears-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ears-test-')), out = path.join(dir, 'ears.mjs');
await build({ entryPoints: [path.join(here, 'src/scripts/ears.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });

const FRAME = 320, NUM = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
let port, delay = 0, failing = 0, calls = 0;
globalThis.AudioContext = class { sampleRate = 16000; state = 'running'; audioWorklet = { addModule: async () => {} }; async resume() {} async close() {} createMediaStreamSource() { return { connect() {} }; } };
globalThis.AudioWorkletNode = class { port = (port = { onmessage: null }); };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [{ readyState: 'live' }] }) } } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Words in a clip: bursts of sound with quiet between. */
function bursts(x) {
  let n = 0, was = false;
  for (let i = 0; i + FRAME <= x.length; i += FRAME) { const is = Math.abs(x[i]) > 0.05; if (is && !was) n++; was = is; }
  return n;
}
globalThis.fetch = async (url, { body }) => {
  calls++; await sleep(delay);
  if (failing > 0) { failing--; throw new TypeError('Failed to fetch'); }
  const n = bursts(body);
  return { ok: true, json: async () => (url === '/api/transcribe' ? { text: NUM.slice(0, n).join(' ') } : { voice: n ? 1 : 0, done: 1 }) };
};
const { openEars } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });

/** Plays [ms of sound, ms of quiet, …] in real time and returns what was sent on as messages, and any trouble. */
async function hear(plan, { slow = 0, fails = 0, failAt = 0, wait = 6000 } = {}) {
  const said = [], trouble = [];
  delay = slow; failing = 0; calls = 0;
  const none = () => {};
  const ears = await openEars({ speaking: () => false, spoken: () => [], names: () => ['Koji'], strict: () => false, patient: () => false, called: () => 'yes', clean: (t) => t,
    maybe: none, voice: none, nothing: none, name: none, stop: none, idle: none, words: (t) => said.push(t), trouble: (w) => trouble.push(w) });
  const frames = [600, ...plan].flatMap((ms, i) => Array(ms / 20).fill(i % 2 ? 0.2 : 0));
  frames.push(...Array(wait / 20).fill(0));
  const t0 = performance.now();
  for (let i = 0; i < frames.length; i++) {
    if (fails && calls >= failAt) { failing = fails; fails = 0; }
    port.onmessage({ data: new Float32Array(FRAME).fill(frames[i]) });
    const ahead = t0 + (i + 1) * 20 - performance.now();
    if (ahead > 1) await sleep(ahead);
  }
  ears.close();
  return { said, trouble };
}
const count = ({ said }) => said.flatMap((t) => t.split(' ')).length;

// One after another: they share the made-up mic.
let r = await hear([300, 200, 300, 200, 300], { wait: 2000 });
assert.deepEqual(r.said, ['one two three'], 'a normal sentence');
// "…eighteen, nineteen. [breath] twenty." The last word comes while a slow connection is still busy with the pause before it.
for (const [gap, slow] of [[500, 800], [500, 1300], [600, 200], [600, 1000], [800, 1300], [2400, 1000]]) {
  r = await hear([300, 200, 300, 200, 300, gap, 300], { slow, wait: 7000 });
  assert.equal(count(r), 4, `the word after a breath is kept (${gap} ms, server ${slow} ms): ${JSON.stringify(r)}`);
}
r = await hear([300, 200, 300, 200, 300, 1300, 120], { slow: 700, wait: 7000 });
assert.equal(count(r), 4, `a very short last word is kept: ${JSON.stringify(r)}`);
// Bumps in the road while it's on its way don't hold the message back for good
r = await hear([300, 200, 300, ...Array(8).fill([700, 180]).flat()], { slow: 900, wait: 5000 });
assert.ok(r.said.length, 'noise after the sentence');
// The connection drops for a moment while the words are on their way
r = await hear([300, 200, 300, 200, 300], { fails: 2, failAt: 1 });
assert.deepEqual([count(r), r.trouble.length], [3, 0], `a dropped connection doesn't lose the sentence: ${JSON.stringify(r)}`);
// A connection that stays down says so, once, and the mic works again after it
r = await hear([300, 200, 300], { fails: 99, failAt: 1, wait: 9000 });
assert.deepEqual([r.said.length, r.trouble.length], [0, 1], `down for good: ${JSON.stringify(r)}`);
r = await hear([300, 200, 300], { wait: 2000 });
assert.deepEqual(r.said, ['one two'], 'works again');
console.log('ears-test: ok');
process.exit(0);
