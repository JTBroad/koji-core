// Test for app/open-url.mjs: URL validation, the BROWSER value, and a note appended to the chat archive when a tool
// runs BROWSER the way gh does (split like a shell, URL appended, no cmd.exe). state/chats.json must stay untouched.
// Usage: node app/open-url-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkUrl, browserCommand } from './open-url.mjs';

const APP = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(APP, 'open-url.mjs');

// Splits a BROWSER value into words the way a shell-like tool does: "double quotes" group spaces.
const splitBrowser = (s) => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

// 1. URL validation
assert.equal(checkUrl('https://x.com').url, 'https://x.com/');
assert.equal(checkUrl('http://localhost:3000/callback').url, 'http://localhost:3000/callback');
assert.ok('error' in checkUrl('file:///etc/passwd'), 'file: must be refused');
assert.ok('error' in checkUrl('javascript:alert(1)'), 'javascript: must be refused');
assert.ok('error' in checkUrl(''), 'empty URL must be refused');
assert.ok('error' in checkUrl('not a url'), 'garbage must be refused');
assert.ok('error' in checkUrl('https://example.com/' + 'a'.repeat(5000)), '5000-char URL must be refused');

// 2. BROWSER value: node runs the script directly, quoted, forward slashes (a path with spaces stays one word)
assert.equal(
  browserCommand('C:\\Program Files\\nodejs\\node.exe', 'D:\\agent\\app\\open-url.mjs'),
  '"C:/Program Files/nodejs/node.exe" "D:/agent/app/open-url.mjs"',
);
assert.deepEqual(splitBrowser(browserCommand(process.execPath, SCRIPT)).slice(1), [SCRIPT.replace(/\\/g, '/')]);

// 3. End-to-end into a throwaway KOJI_HOME with a fake chat
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-open-url-test-'));
try {
  const chatId = 'test-chat-open-url';
  const created = '2026-12-19T12:00:00.000Z';
  const month = created.slice(0, 7);
  fs.mkdirSync(path.join(tmp, 'state'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'archive', 'chats', month), { recursive: true });
  const indexPath = path.join(tmp, 'state', 'chats.json');
  const indexBody = JSON.stringify([{
    id: chatId,
    title: 'Test',
    harness: 'claude',
    model: 'claude-sonnet-5-5',
    effort: 'medium',
    created,
    updated: created,
    turns: 0,
    costUsd: 0,
  }], null, 2);
  fs.writeFileSync(indexPath, indexBody);

  // Run the BROWSER value the way gh does: split it, append the URL, no shell in between.
  const [prog, ...args] = splitBrowser(browserCommand(process.execPath, SCRIPT));
  const browse = (url) => execFileSync(prog, [...args, url], {
    env: { ...process.env, KOJI_HOME: tmp, KOJI_CHAT: chatId },
    stdio: 'pipe',
  });
  const ampUrl = 'https://example.com/login?client_id=abc&redirect_uri=http://localhost:3000/cb&state=xyz';
  browse(ampUrl); // & in the query arrives whole
  browse('javascript:alert(1)'); // refused: exits 0, appends nothing

  assert.equal(fs.readFileSync(indexPath, 'utf8'), indexBody, 'state/chats.json must stay untouched');

  const archivePath = path.join(tmp, 'archive', 'chats', month, `${chatId}.jsonl`);
  const lines = fs.readFileSync(archivePath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 1, 'should append exactly one note');
  assert.equal(lines[0].role, 'note');
  assert.equal(lines[0].link, ampUrl);
  assert.ok(lines[0].text.includes(ampUrl));

  console.log('open-url-test: OK (all checks passed)');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
