// Test app/new-chat.mjs: a chat run opens a new chat in the same harness and model, optionally in a folder. Run: node app/new-chat-test.mjs
// Points KOJI_HOME at a throwaway instance, so the real chats are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'new-chat-test-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/chats';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { createChat, getChat, listChats, markSeen, clearPendingMove, sessionOf, sessionIdFor, readMessages } = await import(pathToFileURL(out).href);
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'new-chat-folder-'));
const script = path.join(here, 'new-chat.mjs');
// Runs the script the way a chat run does: KOJI_CHAT names the chat it's in.
const run = (args, env = {}) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [script, ...args], { env: { ...process.env, KOJI_HOME: tmp, KOJI_CHAT: '', ...env }, encoding: 'utf8' }) };
  } catch (e) {
    return { code: e.status, out: String(e.stderr || e.stdout) };
  }
};

const source = createChat('claude', 'claude-sonnet-5-5', 'high');

test('no chat to start from: says so and opens nothing', () => {
  const before = listChats().length;
  const r = run([]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Not in a chat/);
  assert.equal(listChats().length, before);
});

test('opens a chat with the same harness, model and effort, in the folder given', () => {
  const r = run(['--folder', folder], { KOJI_CHAT: source.id });
  assert.equal(r.code, 0, r.out);
  const id = r.out.match(/\/chat\?id=(\S+)/)?.[1];
  assert.ok(id, r.out);
  const chat = getChat(id);
  assert.equal(chat.harness, 'claude');
  assert.equal(chat.model, 'claude-sonnet-5-5');
  assert.equal(chat.effort, 'high');
  assert.equal(chat.folder, path.resolve(folder));
});

test('no folder given: the chat has none (Koji\'s own folder)', () => {
  const r = run([], { KOJI_CHAT: source.id });
  assert.equal(r.code, 0, r.out);
  assert.equal(getChat(r.out.match(/\/chat\?id=(\S+)/)[1]).folder, undefined);
});

test('a folder that does not exist opens nothing', () => {
  const before = listChats().length;
  const r = run(['--folder', path.join(tmp, 'nope')], { KOJI_CHAT: source.id });
  assert.equal(r.code, 1);
  assert.match(r.out, /does not exist/);
  assert.equal(listChats().length, before);
});

test('the new chat remembers which chat opened it', () => {
  const r = run([], { KOJI_CHAT: source.id });
  assert.equal(getChat(r.out.match(/\/chat\?id=(\S+)/)[1]).openedFrom, source.id);
});

test('--here needs a folder', () => {
  const r = run(['--here'], { KOJI_CHAT: source.id });
  assert.equal(r.code, 1);
  assert.match(r.out, /--here needs --folder/);
});

test('--here moves a started chat: sessions dropped, fresh session id, the run that is ending does not mark it seen', () => {
  const c = createChat('claude', 'claude-sonnet-5-5', 'high');
  markSeen(c.id, 'claude'); // pretend a first turn ran in Koji's folder
  assert.ok(sessionOf(getChat(c.id), 'claude'));
  const r = run(['--here', '--folder', folder], { KOJI_CHAT: c.id });
  assert.equal(r.code, 0, r.out);
  const moved = getChat(c.id);
  assert.equal(moved.folder, path.resolve(folder));
  assert.equal(sessionOf(moved, 'claude'), null);
  assert.notEqual(sessionIdFor(moved), c.id);
  assert.ok(readMessages(c.id).some((m) => m.role === 'note' && /Moved to/.test(m.text)));
  markSeen(c.id, 'claude'); // the old run ends
  assert.equal(sessionOf(getChat(c.id), 'claude'), null);
  clearPendingMove(c.id);
  markSeen(c.id, 'claude'); // the next run, in the new folder
  assert.equal(sessionOf(getChat(c.id), 'claude').id, moved.fresh);
});

test('--attach adds an extra folder to the chat it runs in (once), --detach removes it, the main folder stays', () => {
  const c = createChat('claude', 'claude-sonnet-5-5', 'high');
  markSeen(c.id, 'claude'); // already started: attaching still works
  let r = run(['--attach', folder], { KOJI_CHAT: c.id });
  assert.equal(r.code, 0, r.out);
  run(['--attach', folder], { KOJI_CHAT: c.id }); // twice: still listed once
  assert.deepEqual(getChat(c.id).dirs, [path.resolve(folder)]);
  assert.equal(getChat(c.id).folder, undefined);
  assert.ok(sessionOf(getChat(c.id), 'claude'), 'attaching keeps the session');
  r = run(['--attach', path.join(tmp, 'nope')], { KOJI_CHAT: c.id });
  assert.equal(r.code, 1);
  r = run(['--detach', folder], { KOJI_CHAT: c.id });
  assert.equal(r.code, 0, r.out);
  assert.equal(getChat(c.id).dirs, undefined);
});
