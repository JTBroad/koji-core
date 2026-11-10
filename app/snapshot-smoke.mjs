// Smoke test for the snapshot command: one backup into a new empty temp dir, with no tar on PATH.
// Checks a tarball appeared and holds chats and app-state files. Quick, and touches nothing in the repo.
// Usage: node app/snapshot-smoke.mjs     (round-trip detail lives in snapshot-test.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { unpack } from './snapshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-smoke-'));
const problems = [];
try {
  // PATH holds only node's own folder, so a hidden tar dependency would fail here.
  const env = { ...process.env, PATH: path.dirname(process.execPath) };
  const run = spawnSync(process.execPath, [path.join(root, 'app', 'snapshot.mjs'), out], { env, encoding: 'utf8' });
  if (run.status !== 0) problems.push(`snapshot exited ${run.status}: ${(run.stderr || '').trim()}`);
  const made = fs.readdirSync(out).filter((n) => /^koji-snapshot-.*\.tar\.gz$/.test(n));
  if (made.length !== 1) problems.push(`expected 1 tarball, found ${made.length}`);
  else {
    const names = [...unpack(path.join(out, made[0]))].map((e) => e.name);
    const has = (dir) => names.some((n) => n.startsWith(dir + '/'));
    if (fs.existsSync(path.join(root, 'archive/chats')) && !has('archive/chats')) problems.push('no chats in the snapshot');
    if (!has('state')) problems.push('no app-state files in the snapshot');
    if (names.some((n) => n.startsWith('state/models/'))) problems.push('state/models should be skipped');
    console.log(`${names.length} files in ${made[0]} (${process.platform})`);
  }
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
console.log(problems.length ? 'FAIL: ' + problems.join('; ') : 'PASS');
process.exitCode = problems.length ? 1 : 0;
