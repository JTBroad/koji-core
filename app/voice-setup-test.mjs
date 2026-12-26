// Tests for installing voice from Status → Setup (lib/voice-setup.ts), with fake install scripts. Nothing is downloaded.
// Run: node app/voice-setup-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-setup-test-'));
process.env.KOJI_HOME = tmp;
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
const at = (...p) => path.join(tmp, ...p);
fs.mkdirSync(at('app'));
fs.mkdirSync(at('state'));

// Stands in for both scripts. mode-<part>.txt: ok, fail, slow. python.txt: is there a Python?
const fake = (part, files) => fs.writeFileSync(at('app', part === 'ears' ? 'voice-model.mjs' : 'voice-out.mjs'), `
import fs from 'node:fs';
import path from 'node:path';
const home = process.env.KOJI_HOME, files = ${JSON.stringify(files)}, mode = fs.readFileSync(home + '/mode-${part}.txt', 'utf8');
fs.appendFileSync(home + '/calls.txt', '${part} ' + (process.argv[2] ?? 'install') + '\\n');
if (process.argv[2] === 'check') process.exit(fs.existsSync(home + '/python.txt') ? 0 : 1);
if (process.argv[2] === 'remove') { for (const f of Object.keys(files)) fs.rmSync(home + '/' + f, { force: true }); process.exit(0); }
console.log('Downloading (43%)');
if (mode === 'fail') { console.error('no room on the disk'); process.exit(1); }
if (mode === 'slow') await new Promise((r) => setTimeout(r, 60000));
for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(home + '/' + f), { recursive: true }); fs.writeFileSync(home + '/' + f, text); }
`);
fake('ears', { 'state/models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tokens.txt': 'x', 'state/models/turn/smart-turn.onnx': 'x', 'state/models/turn/silero-vad.onnx': 'x' });
fake('voice', { 'state/voice/ready.json': '{"voices":[{"name":"Preston","kind":"man"}]}' });
const mode = (part, m) => fs.writeFileSync(at(`mode-${part}.txt`), m);
mode('ears', 'ok'); mode('voice', 'ok');

const out = at('bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/voice-setup';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { voiceSetup, startVoiceSetup, cancelVoiceSetup } = await import(pathToFileURL(out).href);
const until = async (ok) => { for (let i = 0; i < 200; i++) { const s = await voiceSetup(); if (ok(s)) return s; await new Promise((r) => setTimeout(r, 50)); } assert.fail('waited too long'); };
const idle = () => until((s) => !s.busy);

test('nothing installed, and Python found once it is there', async () => {
  let s = await voiceSetup();
  assert.deepEqual([s.ears, s.voice, s.python, s.busy, s.failed], [false, false, false, null, null]);
  fs.writeFileSync(at('python.txt'), '');
  s = await voiceSetup();
  assert.equal(s.python, true);
});

test('a failure says why, and stops before the next part', async () => {
  mode('ears', 'fail');
  assert.equal(startVoiceSetup('install', ['ears', 'voice']), null);
  const s = await idle();
  assert.equal(s.failed.part, 'ears');
  assert.match(s.failed.text, /no room on the disk/);
  assert.equal(s.voice, false);
});

test('progress shows, a second start is refused, and Stop is not an error', async () => {
  mode('ears', 'slow');
  startVoiceSetup('install', ['ears', 'voice']);
  const s = await until((x) => x.busy?.percent === 43);
  assert.equal(s.busy.note, 'Downloading');
  assert.match(startVoiceSetup('install', ['voice']), /already/);
  cancelVoiceSetup();
  const after = await idle();
  assert.deepEqual([after.ears, after.voice, after.failed], [false, false, null]);
  assert.match(fs.readFileSync(at('calls.txt'), 'utf8'), /ears remove\n$/); // the half-done part is cleared away
});

test('installs both, skips what is there, and removes one at a time', async () => {
  mode('ears', 'ok');
  startVoiceSetup('install', ['ears', 'voice']);
  let s = await idle();
  assert.deepEqual([s.ears, s.voice, s.failed], [true, true, null]);
  fs.rmSync(at('calls.txt'));
  startVoiceSetup('install', ['ears', 'voice']);
  await idle();
  assert.equal(fs.existsSync(at('calls.txt')), false);
  startVoiceSetup('remove', ['voice']);
  s = await idle();
  assert.deepEqual([s.ears, s.voice], [true, false]);
});
