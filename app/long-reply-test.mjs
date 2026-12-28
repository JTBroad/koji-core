// Test the chat reply limits (12 h total, 2 h of silence) and that a restart waiting on a long reply doesn't freeze
// the other chats. Run: node app/long-reply-test.mjs
// Puts a fake `claude` on PATH and runs turns through the real engine against a throwaway KOJI_HOME. No model calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'long-reply-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
// The fake claude: "chatty" prints a line every 200 ms for 4 s, "silent" says nothing for 60 s,
// "woken" first reports a stopped background job (an empty result) and then answers, anything else answers at once.
fs.writeFileSync(path.join(bin, 'claude.js'), `
const fs = require('fs');
const a = process.argv.slice(2);
if (a.includes('--version')) { console.log('1.0.0'); process.exit(0); }
let stdin = ''; try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
const ends = (w) => [...a, stdin].some((s) => s.trim().endsWith(w));
const answer = () => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 'x', total_cost_usd: 0, result: 'answer' })); process.exit(0); };
if (ends('silent')) setTimeout(answer, 60000);
else if (ends('chatty')) { setInterval(() => console.log(JSON.stringify({ type: 'system', subtype: 'tick' })), 200); setTimeout(answer, 4000); }
else if (ends('woken')) {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, session_id: 'x', total_cost_usd: 4.2, result: '', origin: { kind: 'task-notification' } }));
  setTimeout(() => { console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, num_turns: 3, session_id: 'x', total_cost_usd: 4.28, result: 'real answer' })); process.exit(0); }, WOKEN_MS);
}
else answer();
`.replace('WOKEN_MS', process.env.WOKEN_MS ?? '500'));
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
const base = { paused: true, harnesses: { ...m.getControl().harnesses, claude: true } };
const newChat = () => m.createChat('claude', 'claude-opus-5-5', 'medium');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ok, what, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = ok(); if (v) return v; }
  assert.fail(`never happened: ${what}`);
}
const reply = (chat) => until(() => { const l = m.readMessages(chat.id).at(-1); return ['assistant', 'error'].includes(l?.role) && !m.engine.chatsReplying.includes(chat.id) ? l : null; }, 'a reply');
const start = (chat, message) => assert.equal(m.engine.run('chat', 'user', { chatId: chat.id, message }), null);
// The engine's clock keeps the process alive, so it's ended by hand. That would report success whatever happened:
// count the failures here.
let failed = 0;
const it = (name, fn) => test(name, () => Promise.resolve().then(fn).catch((e) => { failed++; console.error(e); throw e; }));
after(() => { m.engine.stop(); setTimeout(() => process.exit(failed ? 1 : 0), 500).unref(); });

it('a reply that keeps working outlives the silence guard', async () => {
  m.setControl({ ...base, chatQuietMinutes: 2 / 60, chatMaxMinutes: 1 });
  const chat = newChat();
  start(chat, 'chatty');
  assert.equal((await reply(chat)).text, 'answer');
});

it('a silent reply is stopped as stuck', async () => {
  m.setControl({ ...base, chatQuietMinutes: 1 / 60, chatMaxMinutes: 1 });
  const chat = newChat();
  start(chat, 'silent');
  const last = await reply(chat);
  assert.equal(last.role, 'error');
  assert.match(last.text, /went silent.*continue/);
});

it('the total limit still stops a runaway', async () => {
  m.setControl({ ...base, chatQuietMinutes: 5, chatMaxMinutes: 1.5 / 60 });
  const chat = newChat();
  start(chat, 'chatty');
  assert.match((await reply(chat)).text, /hit the .* limit and stopped/);
});

// 12-26: the empty result started the one-minute finish timer, so the real answer was cut off, and the reply was charged the
// whole session. WOKEN_MS=65000 runs it past that minute for real.
it('a stopped background job reported first is not the answer, and only this reply is charged', async () => {
  m.setControl({ ...base, chatQuietMinutes: 5, chatMaxMinutes: 5 });
  const chat = newChat();
  m.appendMessage(chat.id, { time: new Date().toISOString(), role: 'user', text: 'render it' });
  m.appendMessage(chat.id, { time: new Date().toISOString(), role: 'assistant', text: 'started', harness: 'claude', costUsd: 6.7 });
  m.markSeen(chat.id, 'claude', undefined, 6.7);
  start(chat, 'woken');
  const last = await until(() => { const l = m.readMessages(chat.id).at(-1); return l?.text !== 'started' && ['assistant', 'error'].includes(l?.role) ? l : null; }, 'a reply', 80_000);
  assert.equal(last.text, 'real answer');
  assert.ok(Math.abs(last.costUsd - 0.08) < 0.001, `charged ${last.costUsd}`);
});

it('defaults: 12 hours', () => {
  const src = fs.readFileSync(path.join(here, 'src/lib/engine.ts'), 'utf8');
  assert.match(src, /CHAT_MAX_MINUTES = 12 \* 60;/);
});

// Last: the engine stays in "restarting" from here on. process.exit is faked, so the restart can be seen without ending the test.
it('a restart waiting on a long reply holds messages 10 minutes, then lets them run, and restarts once idle', async () => {
  m.setControl({ ...base, chatQuietMinutes: 5, chatMaxMinutes: 5 });
  const realExit = process.exit, realNow = Date.now;
  let exits = 0;
  process.exit = () => { exits++; };
  try {
    const long = newChat(), other = newChat();
    start(long, 'silent');
    m.engine.drain();
    assert.deepEqual(m.engine.sendOrQueue(other.id, 'hello'), { queued: true });
    await sleep(500);
    assert.equal(m.engine.chatsReplying.includes(other.id), false, 'held at first');
    assert.match(m.engine.run('scan', 'manual') ?? '', /restarting/);
    Date.now = () => realNow() + 11 * 60_000;
    m.engine.tick();
    Date.now = realNow;
    assert.equal((await reply(other)).text, 'answer');
    assert.equal(exits, 0, 'the long reply is still running');
    m.engine.stop('stopped');
    await until(() => exits > 0, 'the restart');
    assert.deepEqual(m.engine.sendOrQueue(other.id, 'after'), { queued: true });
  } finally { process.exit = realExit; Date.now = realNow; }
});
