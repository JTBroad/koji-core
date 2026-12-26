// Tests for task threads (lib/task-threads.ts plus the engine around it), with the real engine and a fake `claude`.
// Run: node app/task-thread-test.mjs. Points KOJI_HOME at a throwaway git repo, so the real inbox, chats and plan are never touched.
// The order rules (every interleaving) are checked in app/models/task-model.mjs.
import { test, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'task-thread-test-'));
const at = (...p) => path.join(tmp, ...p);
process.env.KOJI_HOME = tmp;
for (const d of ['inbox', 'state', 'bin', 'projects/demo']) fs.mkdirSync(at(d), { recursive: true });
fs.writeFileSync(at('projects/demo/project.md'), '---\nname: demo\nstatus: active\npath: .\n---\n\nGoal.\n');
fs.writeFileSync(at('.gitignore'), 'state/\nlogs/\narchive/\nbin/\nbundle.mjs\n');

// The fake model: does what state/fake.json says to the item named in its prompt, and logs the prompt.
fs.writeFileSync(at('bin', 'fake.mjs'), `
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const a = process.argv.slice(2), home = process.env.KOJI_HOME;
if (a.includes('--version')) { console.log('9.9.9'); process.exit(0); }
const prompt = a[a.indexOf('-p') + 1], f = JSON.parse(fs.readFileSync(path.join(home, 'state', 'fake.json'), 'utf8'));
fs.appendFileSync(path.join(home, 'state', 'prompts.jsonl'), JSON.stringify({ job: process.env.KOJI_JOB, prompt, resume: a.includes('--resume') }) + '\\n');
const say = (o) => console.log(JSON.stringify(o));
await new Promise((r) => setTimeout(r, f.ms ?? 0));
if (f.write) {
  const file = path.join(home, 'inbox', f.slug + '.md');
  let t = fs.readFileSync(file, 'utf8').trimEnd() + '\\n- 2026-01-02 (koji): ' + f.write + '\\n';
  if (f.for) t = t.replace(/^for: .*/m, 'for: ' + f.for);
  if (f.status) t = t.replace(/^status: .*/m, 'status: ' + f.status);
  fs.writeFileSync(file, t);
  if (f.commit) { execFileSync('git', ['add', 'inbox/' + f.slug + '.md'], { cwd: home }); execFileSync('git', ['commit', '-qm', 'model', '--', 'inbox/' + f.slug + '.md'], { cwd: home }); }
}
if (f.fail) { say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: f.fail }); process.exit(1); }
say({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, result: f.reply ?? 'REPLY' });
`);
if (process.platform !== 'win32') { fs.writeFileSync(at('bin', 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${at('bin', 'fake.mjs')}" "$@"\n`); fs.chmodSync(at('bin', 'claude'), 0o755); } else { // `claude --version` goes through cmd.exe, which needs a real shim
  fs.writeFileSync(at('bin', 'claude.cmd'), `@echo off\r\nset dp0=%~dp0\r\n"${process.execPath}" "%dp0%\\fake.mjs" %*\r\n`);
}
process.env.PATH = at('bin') + path.delimiter + process.env.PATH;

const git = (...a) => execFileSync('git', a, { cwd: tmp, encoding: 'utf8' });
git('init', '-q'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.com'); git('add', '-A'); git('commit', '-qm', 'start');

const out = at('bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/task-threads'; export * from './src/lib/chats'; export * from './src/lib/inbox'; export { engine } from './src/lib/engine'; export { listQueue, enqueue } from './src/lib/queue'; export { readRuns } from './src/lib/runs'; export { readyItems, buildDigest } from './src/lib/heartbeat'; export { wakeLater } from './src/lib/reminders'; export { getControl, setControl } from './src/lib/control'; export { POST as inboxPost, GET as inboxGet } from './src/pages/api/inbox'; export { POST as chatsPost } from './src/pages/api/chats/index';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['node-pty', 'sherpa-onnx-node', '@huggingface/transformers'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __f } from 'node:url'; const require = __cr(import.meta.url); const __filename = __f(import.meta.url); const __dirname = '.';" },
});
const k = await import(pathToFileURL(out).href);
const { engine } = k;
let failed = 0; // the forced exit below comes before the runner sets its own code
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
after(() => { setTimeout(() => process.exit(failed), 200); });

const file = (slug) => at('inbox', `${slug}.md`);
const write = (slug, fm = {}, updates = '- 2026-01-01 (koji): filed.') => fs.writeFileSync(file(slug),
  `---\n${Object.entries({ title: slug, created: '2026-01-01', for: 'user', status: 'open', ...fm }).map(([a, b]) => `${a}: ${/:/.test(b) ? `"${b}"` : b}`).join('\n')}\n---\n\nBody of ${slug}.\n\n## Updates\n${updates}\n`);
const fake = (o) => fs.writeFileSync(at('state', 'fake.json'), JSON.stringify(o));
const prompts = () => { try { return fs.readFileSync(at('state', 'prompts.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
const idle = async () => { for (let n = 0; n < 400; n++) { await new Promise((r) => setTimeout(r, 25)); if (!engine.active.size && !k.listQueue().some((q) => !q.notBefore)) return; } throw new Error('still busy'); };
const until = async (ok) => { for (let n = 0; n < 400 && !ok(); n++) await new Promise((r) => setTimeout(r, 25)); assert.ok(ok(), 'timed out'); };
const post = async (fn, body) => (await fn({ request: new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) })).json();
const answer = (slug, text, choice) => post(k.inboxPost, { action: 'answer', slug, text, choice });
const last = (slug) => k.getItem(slug).updates.at(-1);
const thread = (slug) => k.threadOf(slug);
const said = (slug) => k.readMessages(thread(slug).id);

beforeEach(async () => {
  await idle();
  for (const f of fs.readdirSync(at('inbox'))) fs.unlinkSync(at('inbox', f));
  for (const f of ['chats.json', 'queue.json', 'inbox-scan.json', 'prompts.jsonl', 'runs.jsonl', 'control.json']) fs.rmSync(at('state', f), { force: true });
  k.setControl({ heartbeat: { ...k.getControl().heartbeat, enabled: false } });
  fake({});
});

test('a question in a thread: answered, noted on the file, and nothing runs again', async () => {
  write('ask', { project: 'demo' });
  const r = await answer('ask', 'what is the limit?');
  await idle();
  const chat = thread('ask');
  assert.equal(chat.id, r.chat);
  assert.deepEqual([chat.title, chat.project, chat.task], ['ask', 'demo', 'ask']);
  assert.deepEqual(said('ask').map((m) => [m.role, m.text]), [['user', 'what is the limit?'], ['assistant', 'REPLY']]);
  const i = k.getItem('ask');
  assert.equal(i.for, 'user'); // still the user's turn: only their question was answered
  assert.match(i.updates.at(-2), /\(user\): what is the limit\?$/);
  assert.match(i.updates.at(-1), /\(koji\): answered in its thread: REPLY/);
  assert.deepEqual(engine.scanPending(), []);
  assert.deepEqual(k.readyItems(), []);
  assert.match(prompts()[0].prompt, /thread of one task: inbox\/ask\.md[\s\S]*Body of ask\.[\s\S]*filed\.[\s\S]*what is the limit\?$/);
  assert.doesNotMatch(prompts()[0].prompt, /\(user\): what is the limit/); // not told twice
  assert.equal(git('status', '--porcelain', 'inbox/ask.md'), ''); // committed once the run ended
});

test('the next turn resumes the session and hears only what is new', async () => {
  write('two');
  await answer('two', 'first'); await idle();
  k.addLine(k.getItem('two'), 'koji', 'a beat found something');
  await answer('two', 'second'); await idle();
  const p = prompts()[1];
  assert.equal(p.resume, true);
  assert.match(p.prompt, /new on inbox\/two\.md since your last turn here:\n- .*a beat found something\]\n\nsecond$/);
  assert.doesNotMatch(p.prompt, /Body of two/);
  await answer('two', 'third'); await idle();
  assert.equal(prompts()[2].prompt, 'third'); // nothing new: just the message
});

test('a pick hands the task to Koji, runs at once, and the model closes it', async () => {
  write('bill', { choices: 'Paid | Skipped', pick: 'Paid' });
  fake({ slug: 'bill', write: 'noted as paid', status: 'done', commit: true });
  await answer('bill', 'last week', 'Paid'); await idle();
  assert.equal(k.getItem('bill').status, 'done');
  assert.ok(k.getItem('bill').updates.some((u) => /\(user\): picked Paid\. last week · handed to Koji\./.test(u)));
  assert.equal(prompts().length, 1);
  assert.equal(git('status', '--porcelain', 'inbox/bill.md'), '');
  assert.equal((await answer('bill', '', 'Nope')).error, 'That choice is no longer on this item.');
});

test('a pick the model answered without touching the file stays open to a beat; a plain message on a Koji task does not', async () => {
  write('pick', { choices: 'Go | Stop' }); write('kojis', { for: 'koji' });
  await answer('pick', '', 'Go'); await idle();
  await answer('kojis', 'how is it going?'); await idle();
  assert.deepEqual(k.readyItems().map((i) => i.slug), ['pick']);
  assert.match(k.buildDigest(), /answered in its thread, nothing new\] kojis/);
  assert.deepEqual(engine.scanPending(), []);
});

test('words that only look like a pick are not one', async () => {
  write('paint', { choices: 'Done, got it' });
  await answer('paint', 'picked up the wrong ones'); await idle();
  assert.equal(k.getItem('paint').for, 'user');
});

test('a failed turn leaves the answer for the scan, even if the model wrote on the file first', async () => {
  write('plain'); write('half');
  fake({ fail: 'boom' });
  await answer('plain', 'yes please'); await idle();
  assert.match(last('plain'), /\(user\): yes please$/);
  fake({ fail: 'boom', slug: 'half', write: 'started on it' });
  await answer('half', 'do the thing'); await idle();
  assert.match(last('half'), /\(user\): do the thing \(asked again/);
  assert.deepEqual(engine.scanPending().map((i) => i.slug).sort(), ['half', 'plain']);
  // Answered on the next try: nothing is owed any more
  fake({});
  await answer('half', 'try again'); await idle();
  assert.deepEqual(engine.scanPending().map((i) => i.slug), ['plain']);
});

test('a limit stop, then "continue" waiting for the reset: no scan or beat gets in first', async () => {
  write('lim', { for: 'koji' });
  fake({ fail: "You've hit your limit" });
  await answer('lim', 'build it'); await idle();
  assert.equal(k.readRuns().at(-1).result, 'limited');
  assert.equal(engine.scanPending().length, 1);
  k.enqueue(thread('lim').id, 'continue', new Date(Date.now() + 3600_000).toISOString());
  assert.deepEqual(engine.scanPending(), []);
  assert.deepEqual(k.readyItems(k.queuedTasks()), []);
  assert.match(engine.run('beat', 'manual', { slug: 'lim' }), /message is waiting/);
  fs.rmSync(at('state', 'queue.json'));
  fake({});
  engine.sendOrQueue(thread('lim').id, 'continue'); await idle();
  assert.equal(k.getItem('lim').updates.filter((u) => /\(user\): continue/.test(u)).length, 0);
  assert.match(last('lim'), /answered in its thread/);
});

test('messages sent during a reply wait their turn, and stay off the file until then', async () => {
  write('fast');
  fake({ ms: 600 });
  await answer('fast', 'one');
  assert.equal((await answer('fast', 'two')).queued, true);
  await until(() => engine.active.size);
  assert.ok(!fs.readFileSync(file('fast'), 'utf8').includes('two'));
  await idle();
  assert.deepEqual(k.getItem('fast').updates.slice(1).map((u) => u.replace(/^\S+ /, '')), ['(user): one', '(koji): answered in its thread: REPLY', '(user): two', '(koji): answered in its thread: REPLY']);
});

test('Stop: not picked up again, and a pick goes back to the user', async () => {
  write('halt', { choices: 'Build it | Drop it' });
  fake({ ms: 5000 });
  await answer('halt', '', 'Build it');
  await until(() => [...engine.active.values()].some((a) => a.child?.pid));
  engine.stop('stopped', engine.runForChat(thread('halt').id)); await idle();
  assert.equal(k.getItem('halt').for, 'user');
  assert.match(last('halt'), /stopped in its thread/);
  assert.deepEqual([engine.scanPending(), k.readyItems()], [[], []]);
});

test('a beat and a reply never run on one task at once; the beat lands in the thread', async () => {
  write('work', { for: 'koji' });
  fake({ ms: 500, slug: 'work', write: 'did step 1, see pages/x.html' });
  assert.equal(engine.run('beat', 'manual', { slug: 'work', intent: 'inbox/work.md' }), null);
  assert.equal((await answer('work', 'and step 2?')).queued, true);
  assert.equal(engine.active.size, 1);
  await until(() => k.readRuns().some((r) => r.job === 'beat'));
  fake({}); await idle();
  const m = said('work');
  assert.deepEqual(m.map((x) => [x.role, !!x.ran, x.text]), [['assistant', true, 'did step 1, see pages/x.html'], ['user', false, 'and step 2?'], ['assistant', false, 'REPLY']]);
  const turn = prompts().at(-1);
  assert.equal(turn.resume, false); // a background result is not a session
  assert.doesNotMatch(turn.prompt, /Koji handoff/);
  assert.match(turn.prompt, /did step 1/);
});

test('a beat that wrote nothing says nothing; a scan never opens a thread', async () => {
  write('quiet', { for: 'koji' });
  engine.run('beat', 'manual', { slug: 'quiet', intent: 'inbox/quiet.md' }); await idle();
  assert.equal(thread('quiet'), null);
  fake({ slug: 'quiet', write: 'runs on Sonnet' });
  engine.run('scan', 'manual', { items: [{ slug: 'quiet', title: 'quiet', reason: 'new' }] }); await idle();
  assert.equal(thread('quiet'), null);
});

test('archive marks the task done; restore gives it back without starting a run', async () => {
  write('arch', { for: 'koji' }); write('rep', { remind: '2026-01-04T18:00', repeat: 'week' });
  for (const s of ['arch', 'rep']) k.taskThread(s);
  const both = [thread('arch').id, thread('rep').id];
  const r = await post(k.chatsPost, { action: 'archive', ids: both, archived: true });
  assert.equal(r.tasks, 2); assert.ok(r.next);
  assert.deepEqual([k.getItem('arch').status, k.getItem('rep').status], ['done', 'open']); // a repeat only ends its round
  await post(k.chatsPost, { action: 'archive', ids: [both[0]], archived: false });
  assert.deepEqual([k.getItem('arch').status, k.getItem('arch').for], ['open', 'user']);
  assert.deepEqual(engine.scanPending(), []);
  // And the other way: done and reopened on the item
  await post(k.inboxPost, { action: 'change', slug: 'arch', status: 'done' });
  assert.equal(thread('arch').archived, true);
  await post(k.inboxPost, { action: 'change', slug: 'arch', status: 'open' });
  assert.ok(!thread('arch').archived);
});

test('writing to a parked or done task brings it back, and a wake keeps an unanswered line', async () => {
  write('park', { status: 'later', until: '2099-01-01T09:00' });
  await answer('park', 'one more thing'); await idle();
  assert.equal(k.getItem('park').status, 'open');
  assert.match(prompts()[0].prompt, /parked until 2099-01-01T09:00/);
  // Asked, failed, parked: when it comes back the answer is still owed
  const filed = '2026-01-01', back = '2026-01-02 09:00';
  write('owed', { status: 'later', until: '2026-01-02T09:00' }, `- ${filed} (user): please do X\n- ${filed} (user): moved to Later, back ${back}.`);
  write('rest', { status: 'later', until: '2026-01-02T09:00' }, `- ${filed} (koji): filed.\n- ${filed} (user): moved to Later, back ${back}.`);
  k.wakeLater();
  assert.deepEqual(engine.scanPending().map((i) => i.slug), ['owed']);
});

test('a turn that cannot run saves the answer on the item', async () => {
  write('cap');
  k.setControl({ monthlyCapUsd: 0 });
  const r = await answer('cap', 'yes');
  assert.match(r.saved, /cap/i);
  assert.match(last('cap'), /\(user\): yes$/);
  assert.deepEqual(engine.scanPending().map((i) => i.slug), ['cap']);
});

test('a deleted task leaves a plain chat, and a new task with its name starts its own', async () => {
  write('gone');
  await answer('gone', 'hi'); await idle();
  const old = thread('gone').id;
  k.deleteItem('gone');
  assert.equal(k.getChat(old).task, undefined);
  engine.sendOrQueue(old, 'still here?'); await idle();
  assert.equal(prompts().at(-1).prompt, 'still here?');
  write('gone');
  assert.notEqual(k.taskThread('gone').id, old);
});
