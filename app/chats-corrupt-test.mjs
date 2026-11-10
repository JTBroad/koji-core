// Test that readMessages skips a corrupt transcript line. Run: node app/chats-corrupt-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chats-corrupt-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/chats';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { createChat, appendMessage, readMessages } = await import(pathToFileURL(out).href);

test('a bad line among good ones is skipped', () => {
  const chat = createChat('claude', 'm', null);
  const msg = (role, text) => ({ time: new Date().toISOString(), role, text });
  appendMessage(chat.id, msg('user', 'one'));
  const file = path.join(tmp, 'archive', 'chats', fs.readdirSync(path.join(tmp, 'archive', 'chats'))[0], `${chat.id}.jsonl`);
  fs.appendFileSync(file, '{"time":"2026-10-14T00:00:00Z","role":"assist\n'); // half-written
  appendMessage(chat.id, msg('assistant', 'two'));
  assert.deepEqual(readMessages(chat.id).map((m) => m.text), ['one', 'two']);
});
