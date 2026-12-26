// Test that a chat survives a failed first turn of a new session: Claude saves the session before the usage limit
// stops it, and refuses to create the same id again ("Session ID ... is already in use"). Run: node app/session-retry-test.mjs
// Puts a fake `claude` on PATH, runs chat turns through the real engine against a throwaway KOJI_HOME. No model calls.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-retry-'));
const bin = path.join(tmp, 'bin');
const saved = path.join(tmp, 'sessions');
fs.mkdirSync(bin);
fs.mkdirSync(saved);
// The fake claude: keeps one file per session, like the real one. A message with "over-limit" hits the usage limit.
fs.writeFileSync(path.join(bin, 'claude.js'), `
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
if (a.includes('--version')) { console.log('1.0.0'); process.exit(0); }
let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
const make = a.indexOf('--session-id'), res = a.indexOf('--resume');
const id = a[(make >= 0 ? make : res) + 1];
const file = path.join(${JSON.stringify(saved)}, id);
if (make >= 0 && fs.existsSync(file)) { console.error('Error: Session ID ' + id + ' is already in use.'); process.exit(1); }
if (make < 0 && !fs.existsSync(file)) { console.error('No conversation found with session ID: ' + id); process.exit(1); }
fs.writeFileSync(file, '');
const over = [...a, stdin].some((s) => s.trim().endsWith('over-limit')); // the newest message, not a catch-up quoting it
if (over) console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1798007400 } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: over, session_id: id, total_cost_usd: 0,
  result: over ? "You've hit your 5-hour limit" : 'answer' }));
`);
if (process.platform === 'win32') {
  fs.writeFileSync(path.join(bin, 'claude.cmd'), ['@ECHO off', 'SET dp0=%~dp0', 'SET _prog=node', String.raw`"%_prog%"  "%dp0%\claude.js" %*`, ''].join('\r\n'));
} else {
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec node "${path.join(bin, 'claude.js')}" "$@"\n`, { mode: 0o755 });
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

async function turn(chat, message) {
  const before = m.readMessages(chat.id).length;
  const err = m.engine.run('chat', 'user', { chatId: chat.id, message });
  assert.equal(err, null, `run refused: ${err}`);
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    const last = m.readMessages(chat.id).at(-1);
    if (m.readMessages(chat.id).length > before + 1 && (last?.role === 'assistant' || last?.role === 'error')) return last;
  }
  assert.fail('no reply reached the chat');
}

test('after a fresh start hits the usage limit, the next message works', async () => {
  m.setControl({ paused: false, harnesses: { ...m.getControl().harnesses, claude: true } });
  const chat = m.createChat('claude', 'claude-opus-5-5', 'medium');
  assert.equal((await turn(chat, 'hello')).role, 'assistant');
  m.freshStart(chat.id);
  assert.equal((await turn(chat, 'over-limit')).limited, true);
  const last = await turn(chat, 'continue');
  assert.equal(last.role, 'assistant', `expected an answer, got: ${last.text}`);
  // The working session is kept: the turn after resumes it.
  assert.equal((await turn(chat, 'and again')).role, 'assistant');
});

test('a brand-new chat that hits the limit on turn one resumes the same session', async () => {
  const chat = m.createChat('claude', 'claude-opus-5-5', 'medium');
  assert.equal((await turn(chat, 'over-limit')).limited, true);
  assert.equal(m.getChat(chat.id).fresh, undefined, 'no new id: its own session was saved');
  assert.equal((await turn(chat, 'continue')).role, 'assistant');
});

// The engine keeps timers alive; leave once the report has printed.
let failed = 0; // the forced exit below comes before the runner sets its own code
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
test.after(() => setTimeout(() => process.exit(failed), 1500));
