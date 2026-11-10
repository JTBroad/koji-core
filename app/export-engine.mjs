#!/usr/bin/env node
// Write an engine-only bundle for a copy that can't reach this repo.
//   node app/export-engine.mjs <folder>
// The folder gets the engine files as committed at HEAD (list in app/engine.mjs), plus manifest.json:
// {source: <commit>, date, files: [...], seed: {path: sha1}}. No seed files, no memory, no personal data: seed holds only
// fingerprints of soul and voice (LF text), so a copy can tell that upstream changed them. Commit first: uncommitted edits don't travel.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listFiles, readFileAt, readSeedAt } from './engine.mjs';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] && path.resolve(process.argv[2]);
if (!target) {
  console.error('Usage: node app/export-engine.mjs <folder>');
  process.exit(1);
}
if (fs.existsSync(target) && fs.readdirSync(target).length) {
  console.error(`${target} isn't empty. Pick a new folder.`);
  process.exit(1);
}

const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: SRC, encoding: 'utf8' }).trim();
const { engine, seed } = listFiles(SRC);
for (const f of engine) {
  fs.mkdirSync(path.join(target, path.dirname(f)), { recursive: true });
  fs.writeFileSync(path.join(target, f), readFileAt(SRC, 'HEAD', f));
}
const sha = (b) => crypto.createHash('sha1').update(b.toString('utf8').replace(/\r\n/g, '\n')).digest('hex');
const seedHashes = Object.fromEntries(seed.map((f) => [f, sha(readSeedAt(SRC, 'HEAD', f))]));
const manifest = { source, date: new Date().toISOString().slice(0, 10), files: engine, seed: seedHashes };
fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Wrote ${engine.length} engine files and manifest.json to ${target} (source ${source.slice(0, 7)}).`);
