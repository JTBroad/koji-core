// Test that a failed pi run puts pi's stderr reason in the chat error (no login, no model call).
// Run: node app/pi-error-test.mjs
// Puts a fake `pi` on PATH that behaves like a logged-out pi, runs one chat turn through the real engine
// against a throwaway KOJI_HOME, and reads the error the chat would show.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-error-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
// The fake pi: `--version` works (so the app sees pi as installed). A real run prints the harmless
// session-id warning, then the real logged-out message, and exits 1 without ever sending a result.
fs.writeFileSync(path.join(bin, 'pi.js'), `
if (process.argv.includes('--version')) { console.log('1.1.0'); process.exit(0); }
console.error('No project session found with id abc');
console.error('No API key found for anthropic.');
process.exit(1);
`);
// POSIX: an executable script. Windows: an npm-style shim, which the app's spawnTarget runs through node.
if (process.platform === 'win32') {
  fs.writeFileSync(path.join(bin, 'pi.cmd'), ['@ECHO off', 'SET dp0=%~dp0', 'SET _prog=node', String.raw`"%_prog%"  "%dp0%\pi.js" %*`, ''].join('\r\n'));
} else {
  fs.writeFileSync(path.join(bin, 'pi'), `#!/bin/sh\nexec node "${path.join(bin, 'pi.js')}" "$@"\n`, { mode: 0o755 });
}
process.env.KOJI_HOME = tmp;
process.env.PATH = bin + path.delimiter + process.env.PATH;

const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/engine'; export * from './src/lib/chats'; export * from './src/lib/control';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const m = await import(pathToFileURL(out).href);

test('a failed pi run shows why in the chat, and not the harmless warning', async () => {
  try {
  m.setControl({ paused: false, harnesses: { ...m.getControl().harnesses, pi: true } });
  const chat = m.createChat('pi', 'claude-haiku-5-5', null);
  const err = m.engine.run('chat', 'user', { chatId: chat.id, message: 'hello' });
  assert.equal(err, null, `run refused: ${err}`);
  const deadline = Date.now() + 30_000;
  let last;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    last = m.readMessages(chat.id).at(-1);
    if (last?.role === 'error') break;
  }
  assert.equal(last?.role, 'error', 'no error reached the chat');
  assert.match(last.text, /No API key found for anthropic/);
  assert.doesNotMatch(last.text, /No project session found/);
  } catch (e) { console.error(e); throw e; }
});

// The engine keeps timers alive; leave once the report has printed.
let failed = 0; // the forced exit below comes before the runner sets its own code
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
test.after(() => setTimeout(() => process.exit(failed), 1500));
