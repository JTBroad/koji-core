// Test /fork (chats.ts forkChat, forkBlocker, forkSource, withHandoff). Run: node app/fork-test.mjs
// Points KOJI_HOME at a throwaway instance, so the real chats are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-test-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/chats';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { createChat, getChat, appendMessage, markSeen, setChatProject, forkBlocker, forkChat, forkSource, sessionOf, withHandoff, readMessages } = await import(pathToFileURL(out).href);

const say = (id, role, text) => appendMessage(id, { time: new Date().toISOString(), role, text, ...(role === 'assistant' ? { harness: 'claude', costUsd: 0.25 } : {}) });

test('fork copies up to the last finished reply and skips catch-up when the harness forks', () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-folder-'));
  const src = createChat('claude', 'claude-opus-5-5', 'medium', folder);
  setChatProject([src.id], 'koji-app');

  assert.match(forkBlocker(getChat(src.id), false), /no finished reply/);

  say(src.id, 'user', 'remember plum');
  say(src.id, 'assistant', 'got it, plum');
  markSeen(src.id, 'claude');
  say(src.id, 'user', 'unanswered question');

  assert.match(forkBlocker(getChat(src.id), true), /Wait for the reply/);
  assert.equal(forkBlocker(getChat(src.id), false), null);

  const fork = forkChat(getChat(src.id));
  assert.equal(fork.forkedUpTo, 2);
  assert.equal(fork.forkOf, src.id);
  assert.equal(fork.costUsd, 0, 'copied messages do not double-count cost');
  assert.equal(fork.folder, folder);
  assert.equal(fork.project, 'koji-app');
  assert.equal(fork.main, undefined);
  assert.deepEqual(fork.sessions, {});
  assert.equal(sessionOf(fork, 'claude'), null, 'turn one forks a new session, never resumes the fork id (copied lines bump turns)');
  assert.equal(fork.sideOf, undefined);
  assert.equal(fork.turns, 1);

  const msgs = readMessages(fork.id);
  assert.equal(msgs.length, 3);
  assert.equal(msgs[0].text, 'remember plum');
  assert.equal(msgs[1].text, 'got it, plum');
  assert.equal(msgs[2].role, 'note');
  assert.match(msgs[2].text, /Forked from/);

  assert.equal(forkSource(fork, 'claude'), src.id);
  assert.equal(withHandoff(fork, 'claude', 'what word?', true).prompt, 'what word?');

  const copilotHandoff = withHandoff(fork, 'copilot', 'what word?', false).prompt;
  assert.match(copilotHandoff, /remember plum/);
  assert.match(copilotHandoff, /got it, plum/);
  assert.ok(copilotHandoff.endsWith('what word?'));
});
