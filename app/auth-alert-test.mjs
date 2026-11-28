// Test for the login-failure push (src/lib/authalert.ts). Run: node app/auth-alert-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance. The sender is a fake: nothing is pushed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-alert-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/authalert';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { watchLogin } = await import(pathToFileURL(out).href);

// The real text from the 2026-11-26 outage.
const EXPIRED = 'Failed to authenticate: this login reached its time limit and cannot be renewed. Run `claude auth login` to sign in again';
const pushes = [];
let devices = 1;
const send = async (title, body) => { pushes.push({ title, body }); return devices; };
const run = (result, text = EXPIRED, { harness = 'claude', quiet = false } = {}) => watchLogin(harness, result, text, quiet, send);

test('one push per outage, and again after a success', async () => {
  await Promise.all([run('error'), run('error')]); // side by side
  await run('error');
  assert.equal(pushes.length, 1);
  assert.match(pushes[0].body, /claude auth login/);
  await run('success', 'done');
  await run('error');
  assert.equal(pushes.length, 2);
  await run('success', 'done');
});

test('other failures stay quiet', async () => {
  pushes.length = 0;
  await run('error', 'API Error: 529 overloaded');
  await run('error', 'The test failed to authenticate the fake user'); // only a mention
  await run('error', '');
  await run('stopped');
  await run('timeout');
  await run('limited');
  await run('error', EXPIRED, { harness: 'copilot' }); // not supported
  assert.equal(pushes.length, 0);
});

test('quiet hours hold it, and a push that reached nobody is retried', async () => {
  pushes.length = 0;
  await run('error', EXPIRED, { quiet: true });
  assert.equal(pushes.length, 0);
  devices = 0;
  await run('error', 'Not logged in · Please run /login');
  devices = 1;
  await run('error');
  await run('error');
  assert.equal(pushes.length, 2);
});

test('cleanup', () => fs.rmSync(tmp, { recursive: true, force: true }));
