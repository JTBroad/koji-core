// Test the Copilot CLI additions to chat runs (no login, no model call):
//   1. a harness that refuses --effort for a model gets one retry without it, and the refusal is remembered;
//   2. an out-of-quota error is reported as a usage limit;
//   3. a turn's cost comes from the session's AI credits.
// Run: node app/effort-retry-test.mjs
// Puts a fake `copilot` on PATH, runs a chat turn through the real engine against a throwaway KOJI_HOME.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-retry-'));
const bin = path.join(tmp, 'bin');
fs.mkdirSync(bin);
// The fake copilot: refuses any run that passes --effort; otherwise answers.
fs.writeFileSync(path.join(bin, 'copilot.js'), `
const a = process.argv.slice(2);
if (a.includes('--version')) { console.log('1.0.0'); process.exit(0); }
if (a.includes('--acp')) process.exit(0);
if (a.includes('--effort')) { console.error('Error: Model "gpt-6-sol" does not support reasoning effort configuration.'); process.exit(1); }
console.log(JSON.stringify({ type: 'assistant.message', data: { content: 'answer' } }));
console.log(JSON.stringify({ type: 'result', exitCode: 0, sessionId: 'x', usage: {} }));
`);
if (process.platform === 'win32') {
  fs.writeFileSync(path.join(bin, 'copilot.cmd'), ['@ECHO off', 'SET dp0=%~dp0', 'SET _prog=node', String.raw`"%_prog%"  "%dp0%\copilot.js" %*`, ''].join('\r\n'));
} else {
  fs.writeFileSync(path.join(bin, 'copilot'), `#!/bin/sh\nexec node "${path.join(bin, 'copilot.js')}" "$@"\n`, { mode: 0o755 });
}
process.env.KOJI_HOME = tmp;
process.env.PATH = bin + path.delimiter + process.env.PATH;

const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/engine'; export * from './src/lib/chats'; export * from './src/lib/control'; export { ADAPTERS } from './src/lib/harnesses';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const m = await import(pathToFileURL(out).href);

async function turn(chat, opts) {
  const before = m.readMessages(chat.id).length;
  const err = m.engine.run('chat', 'user', { chatId: chat.id, ...opts });
  assert.equal(err, null, `run refused: ${err}`);
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    const last = m.readMessages(chat.id).at(-1);
    if (m.readMessages(chat.id).length > before + 1 && (last?.role === 'assistant' || last?.role === 'error')) return last;
  }
  assert.fail('no reply reached the chat');
}

test('a refused --effort is retried without it, and remembered', async () => {
  m.setControl({ paused: false, harnesses: { ...m.getControl().harnesses, copilot: true } });
  const chat = m.createChat('copilot', 'gpt-6-sol', 'medium');
  const last = await turn(chat, { message: 'hello' });
  assert.equal(last.role, 'assistant', `expected an answer, got: ${last.text}`);
  assert.equal(last.text, 'answer');
  assert.equal(last.effort, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'state', 'effort-unsupported.json'), 'utf8')), ['copilot:gpt-6-sol']);
});

test('an out-of-quota error is a usage limit', () => {
  const p = m.ADAPTERS.copilot.parse(JSON.stringify({ type: 'session.error', data: { errorType: 'quota', statusCode: 402, message: 'You have exceeded your monthly quota' } }), {});
  assert.deepEqual(p.limit, { resetsAt: null });
  assert.match(p.line, /exceeded your monthly quota/);
});

test('a turn costs the AI credits it used', () => {
  const copilot = m.ADAPTERS.copilot;
  const id = 'cost-test-session';
  copilot.command({ prompt: 'hi', model: 'gpt-6-sol', effort: null, maxUsd: null, tools: 'none', session: { id, first: true } });
  const st = {};
  copilot.parse(JSON.stringify({ type: 'assistant.message', data: { content: 'ok' } }), st);
  copilot.parse(JSON.stringify({ type: 'session.usage_checkpoint', data: { totalNanoAiu: 2_500_000_000 } }), st); // 2.5 credits
  const p = copilot.parse(JSON.stringify({ type: 'result', exitCode: 0, sessionId: id, usage: {} }), st);
  assert.ok(Math.abs(p.done.costUsd - 0.025) < 1e-9);
  assert.match(p.line, /2\.5 AI credits/);
});

// The engine keeps timers alive; leave once the report has printed.
let failed = 0; // the forced exit below comes before the runner sets its own code
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
test.after(() => setTimeout(() => process.exit(failed), 1500));
