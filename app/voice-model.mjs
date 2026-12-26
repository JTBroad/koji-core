// Koji's ears, into state/models/: NVIDIA Parakeet TDT 0.6B v3 (int8, ~490 MB) turns speech into text for the chat mic, and two small
// ones (9 MB, state/models/turn) make hands-free work: Silero VAD (is that a voice?) and Smart Turn v3.2 (are they done, or just pausing?).
// Usage: node app/voice-model.mjs           download what's missing
//        node app/voice-model.mjs remove    delete all of it (the mic button hides again)
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const NAME = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${NAME}.tar.bz2`;
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const MODELS = path.join(HOME, 'state', 'models');
const DIR = path.join(MODELS, NAME), TURN = path.join(MODELS, 'turn');
const SMALL = [
  { file: 'smart-turn.onnx', url: 'https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93/smart-turn-v3.2-cpu.onnx', sha: '2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f' },
  { file: 'silero-vad.onnx', url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx', sha: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6' },
];

if (process.argv[2] === 'remove') {
  fs.rmSync(DIR, { recursive: true, force: true });
  fs.rmSync(TURN, { recursive: true, force: true });
  console.log(`Removed ${path.relative(HOME, DIR)}. Restart the app (node app/up.mjs) to hide the mic.`);
  process.exit(0);
}
for (const { file, url, sha } of SMALL) {
  if (fs.existsSync(path.join(TURN, file))) continue;
  console.log(`Downloading ${url} ...`);
  const res = await fetch(url);
  if (!res.ok) { console.error(`Download failed: HTTP ${res.status}`); process.exit(1); }
  const b = Buffer.from(await res.arrayBuffer()), got = createHash('sha256').update(b).digest('hex');
  if (got !== sha) { console.error(`${file} is not the file I expected (sha256 ${got}), so I didn't keep it.`); process.exit(1); }
  fs.mkdirSync(TURN, { recursive: true });
  fs.writeFileSync(path.join(TURN, file), b);
}
if (fs.existsSync(path.join(DIR, 'tokens.txt'))) {
  console.log(`Already installed: ${path.relative(HOME, DIR)}`);
  process.exit(0);
}

fs.mkdirSync(MODELS, { recursive: true });
const archive = path.join(MODELS, `${NAME}.tar.bz2`);
console.log(`Downloading ${URL} ...`);
const res = await fetch(URL);
if (!res.ok) { console.error(`Download failed: HTTP ${res.status}`); process.exit(1); }
await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(archive));
console.log('Unpacking ...');
const tar = spawnSync('tar', ['-xjf', `${NAME}.tar.bz2`], { cwd: MODELS, stdio: 'inherit' });
fs.rmSync(archive, { force: true });
if (tar.status !== 0) { console.error('Unpacking failed (needs tar with bzip2).'); process.exit(1); }
console.log(`Installed ${path.relative(HOME, DIR)}`);
