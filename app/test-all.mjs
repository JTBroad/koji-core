// Runs every test in app/, a few at a time, and says which failed, so a test can't go stale unnoticed. No model calls.
// Usage: node app/test-all.mjs [word]     (word: only tests with it in the name, e.g. "chat"). Exits 1 if any failed.
// Skipped: frame-escape-test.mjs, which needs a scratch instance (see its header).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = path.dirname(fileURLToPath(import.meta.url));
const SKIP = ['frame-escape-test.mjs'];
const SLOW = ['propose-test.mjs', 'task-thread-test.mjs']; // started first, so the short ones run beside them
const AT_ONCE = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
const word = process.argv[2] ?? '';
const tests = fs.readdirSync(app).filter((f) => f.endsWith('-test.mjs') && f.includes(word) && !SKIP.includes(f))
  .sort((a, b) => SLOW.includes(b) - SLOW.includes(a) || a.localeCompare(b));
if (!tests.length) { console.error(`No test matches "${word}".`); process.exit(1); }

let failed = 0;
const run = (f) => new Promise((done) => {
  const start = Date.now();
  const opts = { cwd: path.dirname(app), timeout: 5 * 60_000, maxBuffer: 50 * 1024 * 1024, windowsHide: true };
  execFile(process.execPath, [path.join(app, f)], opts, (err, stdout, stderr) => {
    if (err) failed++;
    console.log(`${err ? 'FAIL' : 'ok  '}  ${f}  ${((Date.now() - start) / 1000).toFixed(1)}s${err?.killed ? '  stopped: ran too long' : ''}`);
    if (err) console.log(`${stdout}${stderr}`.trim().split('\n').slice(-25).map((l) => `      ${l}`).join('\n'));
    done();
  });
});
const queue = [...tests];
await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (queue.length) await run(queue.shift()); }));
console.log(`${tests.length - failed} of ${tests.length} passed. Not run: ${SKIP.join(', ')}.`);
process.exit(failed ? 1 : 0);
