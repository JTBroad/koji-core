// Test that a reply's background job can still be heard from: the harness stays open after its answer, writes a
// follow-up when the job ends, and that follow-up reaches the chat (once, and only its own cost).
// Run: node app/late-answer-test.mjs
// Puts a fake `claude` on PATH and runs turns through the real engine against a throwaway KOJI_HOME. No model calls.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'late-answer-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
// The delays are wide on purpose: on Windows the app spends a second or so listing the processes left running.
// The fake claude, by the last word of the message. "job4000": answer, stay open with a background task, and write a
// follow-up 4 s later (the number). "twice": two answers before it exits.
// "both4000": a job that reports twice, a moment apart. "slow": answer after 5 s. Anything else: answer at once. Every answer carries the prompt it got.
fs.writeFileSync(path.join(bin, 'claude.js'), `
const fs = require('fs');
const a = process.argv.slice(2);
if (a.includes('--version')) { console.log('1.0.0'); process.exit(0); }
const prompt = a[a.indexOf('-p') + 1];
const say = (o) => console.log(JSON.stringify(o));
const result = (cost, text, extra) => say({ type: 'result', subtype: 'success', is_error: false, num_turns: 2, session_id: 'x', total_cost_usd: cost, result: text, ...extra });
if (prompt.trim().endsWith('bar job4000')) fs.writeFileSync(process.env.KOJI_PROGRESS, 'starting\\nframe 1/9\\r\\x1b[32mframe 4/9 (44%)\\x1b[0m\\r');
const job = /(?:job|both)(\\d+)$/.exec(prompt.trim());
const both = /both\\d+$/.test(prompt.trim());
if (job) {
  say({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 't', description: 'Render the film' }] });
  result(1, 'rendering');
  const late = (cost, text) => result(cost, text, { origin: { kind: 'task-notification' } });
  setTimeout(() => { if (both) late(1.1, 'the first file is done'); setTimeout(() => { late(1.25, 'the render is done'); process.exit(0); }, both ? 300 : 0); }, Number(job[1]));
} else if (prompt.trim().endsWith('twice')) {
  result(1, 'first answer');
  result(1.1, 'the job ended', { origin: { kind: 'task-notification' } });
  process.exit(0);
} else {
  const done = () => { result(2, 'got: ' + prompt); process.exit(0); };
  if (prompt.trim().endsWith('slow')) setTimeout(done, 5000); else done();
}
`);
if (process.platform === 'win32') {
  fs.writeFileSync(path.join(bin, 'claude.cmd'), ['@ECHO off', 'SET dp0=%~dp0', 'SET _prog=node', String.raw`"%_prog%"  "%dp0%\claude.js" %*`, ''].join('\r\n'));
} else {
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec node "${path.join(bin, 'claude.js')}" "$@"\n`, { mode: 0o755 });
}
process.env.KOJI_HOME = tmp;
process.env.KOJI_GRACE_MS = '300'; // the minute the app waits for the harness to exit
process.env.PATH = bin + path.delimiter + process.env.PATH;

const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/engine'; export * from './src/lib/chats'; export * from './src/lib/control'; export * from './src/lib/runs';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const m = await import(pathToFileURL(out).href);
const base = { paused: true, harnesses: { ...m.getControl().harnesses, claude: true } };
m.setControl(base);
const newChat = () => m.createChat('claude', 'claude-opus-5-5', 'medium');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(ok, what, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = ok(); if (v) return v; }
  assert.fail(`never happened: ${what}`);
}
const said = (chat) => m.readMessages(chat.id).filter((x) => x.role === 'assistant');
const turn = async (chat, message) => {
  const n = m.readMessages(chat.id).filter((x) => x.role === 'user').length;
  assert.equal(m.engine.run('chat', 'user', { chatId: chat.id, message }), null);
  await until(() => m.readMessages(chat.id).filter((x) => x.role === 'user').length > n && !m.engine.chatsReplying.includes(chat.id), 'a reply');
};
const gone = () => until(() => !m.engine.leftoverJobs.length, 'the job ending');
// The engine's clock keeps the process alive, so it's ended by hand. That would report success whatever happened:
// count the failures here.
let failed = 0;
const it = (name, fn) => test(name, () => Promise.resolve().then(fn).catch((e) => { failed++; console.error(e); throw e; }));
after(() => { m.engine.stop(); setTimeout(() => process.exit(failed ? 1 : 0), 500).unref(); });

it('the follow-up reaches the chat, with only its own cost', async () => {
  const chat = newChat();
  await turn(chat, 'job4000');
  assert.deepEqual(said(chat).map((x) => x.text), ['rendering']);
  assert.equal(m.engine.leftoverJobs[0].note, 'Render the film');
  const late = await until(() => said(chat)[1], 'the follow-up');
  assert.equal(late.text, 'the render is done');
  assert.ok(late.followUp, 'marked as a follow-up');
  assert.ok(Math.abs(late.costUsd - 0.25) < 0.001, `charged ${late.costUsd}`);
  assert.equal(m.getChat(chat.id).sessions.claude.total, 1.25, 'the running total');
  assert.ok(Math.abs(m.getChat(chat.id).costUsd - 1.25) < 0.001, `chat cost ${m.getChat(chat.id).costUsd}`);
  assert.ok(m.readRuns().some((r) => r.id.endsWith('-late') && Math.abs(r.costUsd - 0.25) < 0.001), 'the spend log');
  await gone();
  await turn(chat, 'thanks');
  assert.match(said(chat).at(-1).text, /posted this follow-up[\s\S]*the render is done[\s\S]*thanks$/, 'the next turn is told what was posted');
  await turn(chat, 'again');
  assert.doesNotMatch(said(chat).at(-1).text, /posted this follow-up/, 'told once');
});

it('a message sent meanwhile is told not to watch too, and the follow-up waits for its reply', async () => {
  const chat = newChat();
  await turn(chat, 'job4000');
  await turn(chat, 'slow'); // the job ends while this one is replying
  await until(() => said(chat)[2], 'the follow-up');
  assert.match(said(chat)[1].text, /still running in the background \(Render the film\)/);
  assert.equal(said(chat)[2].text, 'the render is done');
  await gone();
});

it('two jobs ending together in one chat speak once', async () => {
  const chat = newChat();
  await turn(chat, 'job6000');
  await turn(chat, 'job4000');
  await gone();
  await sleep(300);
  assert.equal(said(chat).filter((x) => x.followUp).length, 1);
  assert.equal(m.readRuns().filter((r) => r.id.endsWith('-late') && r.summary.includes('not shown')).length, 1, 'the other is still logged and charged');
});

it('one job that reports twice is heard both times', async () => {
  const chat = newChat();
  await turn(chat, 'both4000');
  await gone();
  await sleep(300);
  assert.deepEqual(said(chat).map((x) => x.text), ['rendering', 'the first file is done', 'the render is done']);
  assert.ok(Math.abs(said(chat)[2].costUsd - 0.15) < 0.001, `charged ${said(chat)[2].costUsd}`);
});

it('Stop on the job means no follow-up', async () => {
  const chat = newChat();
  await turn(chat, 'job4000');
  assert.equal(m.engine.stopLeftover(m.engine.leftoverJobs[0].id), true);
  await sleep(5000);
  assert.equal(said(chat).length, 1);
});

it('a job that ends before the harness exits keeps the earlier answer', async () => {
  const chat = newChat();
  await turn(chat, 'twice');
  assert.equal(said(chat).length, 1);
  assert.equal(said(chat)[0].text, 'first answer\n\nthe job ended');
  assert.ok(Math.abs(said(chat)[0].costUsd - 1.1) < 0.001, `charged ${said(chat)[0].costUsd}`);
});

it('the row says how far a job is, and an old log is not shown', async () => {
  const chat = newChat();
  await turn(chat, 'bar job4000');
  assert.equal(m.engine.leftoverJobs[0].progress, 'frame 4/9 (44%)');
  await gone();
  const log = path.join(tmp, 'state', 'progress', `${chat.id}.log`);
  fs.utimesSync(log, new Date(0), new Date(0));
  await turn(chat, 'job4000');
  assert.equal(m.engine.leftoverJobs[0].progress, undefined);
  await gone();
});

it('turned off, nothing is added', async () => {
  m.setControl({ ...base, lateAnswers: false });
  const chat = newChat();
  await turn(chat, 'job2000');
  await gone();
  await sleep(300);
  assert.equal(said(chat).length, 1);
  m.setControl({ ...base, lateAnswers: true });
});

it('after an app restart the chat says the follow-up was lost, once', async () => {
  const chat = newChat();
  fs.writeFileSync(path.join(tmp, 'state', 'leftovers.json'), JSON.stringify([
    { id: 'old', pid: 999999, chatId: chat.id, job: 'chat', harness: 'claude', started: new Date().toISOString(), note: 'Render the film', follows: true },
  ]));
  m.engine.loadLeftovers();
  m.engine.loadLeftovers();
  const notes = m.readMessages(chat.id).filter((x) => x.role === 'note');
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /restarted[\s\S]*Render the film/);
});
