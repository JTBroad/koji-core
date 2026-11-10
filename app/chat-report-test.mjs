// Test for the chat-result sweep (src/lib/inbox.ts: stampChat, sweepChatReports). Run: node app/chat-report-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance, so the real inbox and chats are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-report-'));
process.env.KOJI_HOME = tmp;
fs.mkdirSync(path.join(tmp, 'inbox'), { recursive: true });
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/inbox'; export * from './src/lib/chats';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { createItem, changeItem, getItem, listInbox, stampChat, sweepChatReports, createChat, readMessages } = await import(pathToFileURL(out).href);

test('stamp, post once, then nothing', () => {
  const chat = createChat('claude', 'm', null);
  const old = createItem('Old item', 'user', 'was here before').item;
  const before = new Set(listInbox().map((i) => i.slug));
  const made = createItem('Look into widgets', 'koji', 'body', { by: 'koji', note: 'filed from chat.' }).item;
  const byUser = createItem('Made by hand', 'user', 'form').item;
  assert.equal(stampChat(before, chat.id).length, 1); // only the Koji-made new item
  assert.equal(getItem(made.slug).extra.chat, chat.id);
  assert.equal(getItem(byUser.slug).extra?.chat, undefined);
  assert.equal(getItem(old.slug).extra?.chat, undefined);
  assert.equal(stampChat(before, chat.id).length, 0); // already stamped

  assert.equal(sweepChatReports().paths.length, 0); // not done yet
  changeItem(made.slug, { update: 'found three widgets', status: 'done' });
  const first = sweepChatReports();
  assert.deepEqual(first.chats, [chat.id]);
  const notes = readMessages(chat.id).filter((m) => m.role === 'note');
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /^Done: Look into widgets/);
  assert.ok(notes[0].text.endsWith(`(inbox/${made.slug}.md)`));
  assert.equal(getItem(made.slug).extra.reported, 'yes');
  assert.equal(sweepChatReports().paths.length, 0); // exactly once
  assert.equal(readMessages(chat.id).filter((m) => m.role === 'note').length, 1);
});

test('a chat that is gone is dropped without throwing', () => {
  const { item } = createItem('Orphan', 'koji', 'b', { extra: { chat: 'no-such-chat' } });
  changeItem(item.slug, { status: 'done' });
  const r = sweepChatReports();
  assert.equal(r.chats.length, 0);
  assert.equal(r.paths.length, 1);
  assert.equal(getItem(item.slug).extra.reported, 'yes');
});

test('cleanup', () => fs.rmSync(tmp, { recursive: true, force: true }));
