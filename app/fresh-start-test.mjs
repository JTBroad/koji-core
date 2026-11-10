// Test the fresh start (chats.ts freshStart): same chat and folder, sessions dropped, the next turn gets a short handoff. Run: node app/fresh-start-test.mjs
// Points KOJI_HOME at a throwaway instance, so the real chats are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-start-test-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/chats';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { createChat, getChat, appendMessage, markSeen, sessionOf, sessionIdFor, freshStart, withHandoff, readMessages } = await import(pathToFileURL(out).href);

const say = (id, role, text) => appendMessage(id, { time: new Date().toISOString(), role, text, ...(role === 'assistant' ? { harness: 'claude' } : {}) });

test('fresh start drops the session, keeps the chat, and hands off the history', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fresh-start-folder-'));
  const chat = createChat('claude', 'claude-opus-5-5', 'medium', folder);
  say(chat.id, 'user', 'first question');
  say(chat.id, 'assistant', 'first answer');
  markSeen(chat.id, 'claude');
  assert.equal(sessionOf(getChat(chat.id), 'claude').id, chat.id);
  // Resumed: nothing missed, so the message goes as-is.
  assert.equal(withHandoff(getChat(chat.id), 'claude', 'next').prompt, 'next');

  freshStart(chat.id);
  const after = getChat(chat.id);
  assert.equal(after.folder, folder, 'folder kept');
  assert.equal(after.title, 'first question', 'title kept');
  assert.equal(sessionOf(after, 'claude'), null, 'no session to resume');
  assert.notEqual(sessionIdFor(after), chat.id, 'a new session id');
  const note = readMessages(chat.id).at(-1);
  assert.equal(note.role, 'note');
  assert.equal(note.restart, true);

  const h = withHandoff(after, 'claude', 'next');
  assert.match(h.prompt, /earlier session/);
  assert.match(h.prompt, /first question/);
  assert.match(h.prompt, /first answer/);
  assert.ok(h.prompt.endsWith('next'));

  // After the fresh session's first turn, it resumes under the new id.
  const freshId = sessionIdFor(after);
  say(chat.id, 'user', 'next');
  say(chat.id, 'assistant', 'answer');
  markSeen(chat.id, 'claude');
  assert.equal(sessionOf(getChat(chat.id), 'claude').id, freshId);
  assert.equal(withHandoff(getChat(chat.id), 'claude', 'again').prompt, 'again');
});

test('fresh start on an unknown chat returns null', () => {
  assert.equal(freshStart('nope'), null);
});
