// Voice typing model: downloads NVIDIA Parakeet TDT 0.6B v3 (int8, ~490 MB) into state/models/ for the chat mic.
// Usage: node app/voice-model.mjs           download and unpack (skips if already there)
//        node app/voice-model.mjs remove    delete it (the mic button hides again)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const NAME = 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8';
const URL = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${NAME}.tar.bz2`;
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const MODELS = path.join(HOME, 'state', 'models');
const DIR = path.join(MODELS, NAME);

if (process.argv[2] === 'remove') {
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log(`Removed ${path.relative(HOME, DIR)}. Restart the app (node app/up.mjs) to hide the mic.`);
  process.exit(0);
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
