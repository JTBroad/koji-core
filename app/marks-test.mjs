// Tests for marks: Later, a reminder, or Koji's question on a normal chat (lib/marks.ts), with the real engine and a fake `claude`.
// Run: node app/marks-test.mjs. Points KOJI_HOME at a throwaway git repo, so the real inbox and chats are never touched.
import { test, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'marks-test-'));
const at = (...p) => path.join(tmp, ...p);
process.env.KOJI_HOME = tmp;
for (const d of ['inbox', 'state', 'bin', 'projects/live']) fs.mkdirSync(at(d), { recursive: true });
fs.writeFileSync(at('projects/live/project.md'), '---\nname: live\nstatus: active\npath: .\n---\n\nGoal.\n');
fs.writeFileSync(at('.gitignore'), 'state/\nlogs/\narchive/\nbin/\nbundle.mjs\n');

// The fake model logs its prompt, and runs new-chat.mjs with the flags in state/fake.json, the way a chat run would.
fs.writeFileSync(at('bin', 'fake.mjs'), `
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2), home = process.env.KOJI_HOME;
if (a.includes('--version')) { console.log('9.9.9'); process.exit(0); }
const f = JSON.parse(fs.readFileSync(path.join(home, 'state', 'fake.json'), 'utf8'));
fs.appendFileSync(path.join(home, 'state', 'prompts.jsonl'), JSON.stringify({ job: process.env.KOJI_JOB, prompt: a[a.indexOf('-p') + 1] }) + '\\n');
for (const flags of f.flags ?? []) { const r = spawnSync(process.execPath, [${JSON.stringify(path.join(here, 'new-chat.mjs'))}, ...flags], { encoding: 'utf8' }); fs.appendFileSync(path.join(home, 'state', 'said.txt'), r.stdout + r.stderr); }
await new Promise((r) => setTimeout(r, f.ms ?? 0));
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01, result: 'REPLY' }));
`);
if (process.platform !== 'win32') { fs.writeFileSync(at('bin', 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${at('bin', 'fake.mjs')}" "$@"\n`); fs.chmodSync(at('bin', 'claude'), 0o755); }
else fs.writeFileSync(at('bin', 'claude.cmd'), `@echo off\r\nset dp0=%~dp0\r\n"${process.execPath}" "%dp0%\\fake.mjs" %*\r\n`);
process.env.PATH = at('bin') + path.delimiter + process.env.PATH;
const git = (...a) => execFileSync('git', a, { cwd: tmp, encoding: 'utf8' });
git('init', '-q'); git('config', 'user.name', 'test'); git('config', 'user.email', 'test@example.com'); git('add', '-A'); git('commit', '-qm', 'start');

const out = at('bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/marks'; export * from './src/lib/chats'; export * from './src/lib/inbox'; export { engine } from './src/lib/engine'; export { listQueue } from './src/lib/queue'; export { scanCandidates } from './src/lib/scan'; export { wakeLater } from './src/lib/reminders'; export { taskRows } from './src/lib/task-rows'; export { bucketOf, splitTask } from './src/lib/one-list'; export { nextTask } from './src/lib/projects'; export { getControl, setControl } from './src/lib/control'; export { ADAPTERS } from './src/lib/harnesses'; export { POST as inboxPost } from './src/pages/api/inbox'; export { POST as chatsPost } from './src/pages/api/chats/index'; export { DELETE as chatDelete } from './src/pages/api/chats/[id]';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['node-pty', 'sherpa-onnx-node', '@huggingface/transformers'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __f } from 'node:url'; const require = __cr(import.meta.url); const __filename = __f(import.meta.url); const __dirname = '.';" },
});
const k = await import(pathToFileURL(out).href);
const { engine } = k;
let failed = 0;
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
after(() => { setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a file still held: the system cleans temp */ } process.exit(failed); }, 200); });

const fake = (o) => fs.writeFileSync(at('state', 'fake.json'), JSON.stringify(o));
const read = (f) => { try { return fs.readFileSync(at('state', f), 'utf8'); } catch { return ''; } };
const prompts = () => read('prompts.jsonl').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l).prompt);
const idle = async () => { for (let n = 0; n < 600; n++) { await new Promise((r) => setTimeout(r, 25)); if (!engine.active.size && !k.listQueue().length) return; } throw new Error('still busy'); };
const post = async (fn, body) => { const r = await fn({ request: new Request('http://x', { method: 'POST', body: JSON.stringify(body) }) }); return { ...(await r.json()), code: r.status }; };
const inbox = (body) => post(k.inboxPost, body);
const say = async (id, message) => { const r = await post(k.chatsPost, { action: 'send', id, message }); await idle(); return r; };
const files = () => fs.readdirSync(at('inbox')).map((f) => f.replace('.md', ''));
const soon = (days = 2) => k.morningIn(days);
const bucket = (slug, now = Date.now()) => { const t = k.taskRows(new Set(), new Set()).find((x) => x.slug === slug); return t && k.bucketOf(t, now); };
const clean = () => assert.equal(git('status', '--porcelain'), '');
async function chat(title = 'Dune movies', o = {}) {
  const c = k.createChat('claude', k.getControl().heartbeat.model, 'high');
  if (o.project) k.setChatProject([c.id], o.project);
  fake({}); await say(c.id, title);
  return c.id;
}

beforeEach(async () => {
  await idle();
  for (const f of files()) fs.unlinkSync(at('inbox', `${f}.md`));
  if (git('status', '--porcelain')) { git('add', '-A'); git('commit', '-qm', 'reset'); }
  for (const f of ['chats.json', 'queue.json', 'inbox-scan.json', 'prompts.jsonl', 'runs.jsonl', 'said.txt']) fs.rmSync(at('state', f), { force: true });
  k.setControl({ heartbeat: { ...k.getControl().heartbeat, enabled: false } });
  fake({});
});

test('Later on a normal chat: a small item, away until its day, and nothing runs on it', async () => {
  const id = await chat('Dune movies', { project: 'live' }), until = soon();
  const r = await inbox({ action: 'mark', chat: id, until });
  assert.equal(r.slug, 'dune-movies');
  const i = k.getItem(r.slug);
  assert.deepEqual([i.for, i.status, i.from, i.extra.until, i.extra.project, k.getChat(id).task], ['user', 'later', 'thread', until, 'live', r.slug]);
  assert.match(i.body, new RegExp(`archive/chats/\\d{4}-\\d\\d/${id}\\.jsonl`));
  assert.ok(!i.body.includes('REPLY')); // nothing that was said goes into the file
  assert.equal(bucket(r.slug), 'upcoming');
  k.wakeLater(new Date(until).getTime() + 1000);
  assert.equal(k.getItem(r.slug).status, 'open');
  assert.equal(bucket(r.slug, new Date(until).getTime() + 1000), 'needs');
  assert.deepEqual(k.scanCandidates({}), []); // it asks nothing of Koji
  assert.equal(k.nextTask('live', k.listInbox()), undefined); // and isn't the project's next task
});

test('a message before the day keeps the day; after it, the chat is a plain one again', async () => {
  const id = await chat(), { slug } = await inbox({ action: 'mark', chat: id, until: soon() });
  await say(id, 'one more thing');
  assert.equal(k.getItem(slug).status, 'later');
  assert.match(prompts().at(-1), /set to come back to the user at .*one more thing$/s);
  k.wakeLater(new Date(soon(3)).getTime());
  await say(id, 'ok, back');
  assert.equal(k.getItem(slug), null);
  assert.equal(k.getChat(id).task, undefined);
  assert.equal(prompts().at(-1), 'ok, back'); // no task text in front
  assert.equal(k.readMessages(id).at(-1).text, 'REPLY');
  clean();
});

test('a reminder that repeats: answering ends the round, the next one stays', async () => {
  const id = await chat(), { slug } = await inbox({ action: 'mark', chat: id, remind: soon(1), repeat: 'week' });
  assert.equal(bucket(slug), 'upcoming');
  const past = k.morningIn(-1);
  fs.writeFileSync(at('inbox', `${slug}.md`), fs.readFileSync(at('inbox', `${slug}.md`), 'utf8').replace(/^remind: .*$/m, `remind: "${past}"`));
  assert.equal(bucket(slug), 'needs');
  await say(id, 'did it');
  const i = k.getItem(slug);
  assert.equal(i.status, 'open'); assert.ok(new Date(i.extra.remind) > new Date()); assert.equal(k.getChat(id).task, slug);
  assert.deepEqual(k.scanCandidates({}), []);
  clean();
});

test('where it does not go: a main thread, a side chat, an empty chat, a time that passed, twice', async () => {
  const id = await chat();
  const no = async (body, code) => { const r = await inbox({ action: 'mark', until: soon(), ...body }); assert.equal(r.code, code, JSON.stringify(r)); assert.ok(r.error); };
  const c = k.getChat(id);
  await no({ chat: k.mainThread('live', c.harness, c.model, 'high').id }, 409);
  await no({ chat: k.createSideChat(c).id }, 409);
  await no({ chat: k.createChat(c.harness, c.model, 'high').id }, 409);
  await no({ chat: 'nope' }, 409);
  await no({ chat: id, until: k.morningIn(-1) }, 400);
  await no({ chat: id, until: '', remind: '' }, 400);
  await no({ chat: id, until: '', remind: soon(), repeat: 'year' }, 400);
  assert.deepEqual(files(), []);
  await inbox({ action: 'mark', chat: id, until: soon() });
  await no({ chat: id }, 409);
});

test('Undo takes it back; Done archives the chat, and talking to it again starts clean', async () => {
  const id = await chat();
  let { slug } = await inbox({ action: 'mark', chat: id, until: soon() });
  await inbox({ action: 'unmark', slug });
  assert.deepEqual([files(), k.getChat(id).task], [[], undefined]); clean();
  ({ slug } = await inbox({ action: 'mark', chat: id, until: soon() }));
  await inbox({ action: 'change', slug, status: 'done' });
  assert.ok(k.getChat(id).archived);
  await say(id, 'again');
  assert.deepEqual([files(), k.getChat(id).task, k.getChat(id).archived], [[], undefined, undefined]); clean();
  // Archived from the list instead, then restored
  ({ slug } = await inbox({ action: 'mark', chat: id, remind: soon() }));
  assert.equal((await post(k.chatsPost, { action: 'archive', ids: [id] })).tasks, 0); // not a task to the user
  assert.equal(k.getItem(slug).status, 'done');
  await post(k.chatsPost, { action: 'archive', ids: [id], archived: false });
  assert.deepEqual([files(), k.getChat(id).task], [[], undefined]);
  // A done one doesn't stop a new one
  ({ slug } = await inbox({ action: 'mark', chat: id, until: soon() }));
  await inbox({ action: 'change', slug, status: 'done' });
  assert.ok((await inbox({ action: 'mark', chat: id, until: soon() })).ok);
  assert.equal(files().length, 1);
});

test('deleting the chat takes its mark along; unmark never deletes a real task', async () => {
  const id = await chat(), { slug } = await inbox({ action: 'mark', chat: id, until: soon() });
  assert.equal(k.chatDelete({ params: { id } }).status, 200);
  assert.equal(k.getItem(slug), null); clean();
  const t = k.createItem('Real', 'user', 'x').item.slug;
  assert.equal((await inbox({ action: 'unmark', slug: t })).code, 404);
  assert.ok(k.getItem(t));
});

test('Koji flags a chat it can’t go on with: Needs you, buttons, and the answer clears it', async () => {
  const id = await chat('Plan the trip');
  fake({ flags: [['--needs', 'Which week: 3 or 4?', '--choices', 'Week 3 | Week 4', '--pick', 'Week 3']] });
  await say(id, 'book it');
  const slug = k.getChat(id).task, i = k.getItem(slug);
  assert.deepEqual([i.title, i.extra.choices, i.extra.pick, i.extra.ask, i.for], ['Which week: 3 or 4?', 'Week 3 | Week 4', 'Week 3', 'yes', 'user']);
  assert.equal(i.extra.chat, undefined); // or "Done: ..." would be posted into the chat later
  assert.equal(bucket(slug), 'needs');
  clean(); // the app committed what the script wrote
  assert.match(git('log', '-1', '--format=%s'), /asked in a chat/);
  fake({});
  await inbox({ action: 'answer', slug, choice: 'Week 4' }); await idle();
  assert.equal(prompts().at(-1), 'picked Week 4.');
  assert.deepEqual([files(), k.getChat(id).task], [[], undefined]); clean();
});

test('flagged on a main thread: Done clears the question and leaves the thread', async () => {
  const c = k.mainThread('live', 'claude', k.getControl().heartbeat.model, 'high');
  fake({ flags: [['--needs', 'Ship it?']] }); await say(c.id, 'go');
  const slug = k.getChat(c.id).task;
  assert.equal(k.getItem(slug).extra.project, 'live');
  await inbox({ action: 'change', slug, status: 'done' });
  assert.equal(k.getChat(c.id).archived, undefined);
  fake({}); await say(c.id, 'next');
  assert.deepEqual(files(), []);
});

test('flag twice, take it back, or in the wrong place', async () => {
  const id = await chat();
  fake({ flags: [['--needs', 'First?'], ['--needs', 'Second?', '--choices', 'A | B']] }); await say(id, 'x');
  assert.equal(files().length, 1); assert.equal(k.getItem(k.getChat(id).task).title, 'Second?'); clean();
  fake({ flags: [['--needs', 'Never mind?'], ['--needs-off']] }); await say(id, 'y');
  assert.deepEqual([files(), k.getChat(id).task], [[], undefined]); clean();
  assert.match(read('said.txt'), /Taken back/);
  // The user's own time stays
  const { slug } = await inbox({ action: 'mark', chat: id, remind: soon() });
  fake({ flags: [['--needs', 'Now?']] }); await say(id, 'z');
  assert.match(read('said.txt'), /already comes back/); assert.equal(k.getItem(slug).extra.ask, undefined);
  for (const q of [{ question: '' }, { question: 'x'.repeat(161) }, { question: 'a?', choices: 'a|b|c|d' }, { question: 'a?', choices: 'a|b', pick: 'c' }]) assert.ok(k.flagChat(id, q).error, JSON.stringify(q));
  // A real task's thread asks on its task
  const t = k.createItem('Real', 'user', 'x').item, th = k.createTaskChat(t.slug, 'Real', undefined, { harness: 'claude', model: 'm', effort: null });
  assert.match(k.flagChat(th.id, { question: 'a?' }).error, /inbox\/real\.md/);
});

test('a waiting file that was made and deleted before a commit does not hold up the others', async () => {
  const id = await chat(), other = await chat('Other');
  fake({ ms: 400 }); const p = say(other, 'busy');
  await new Promise((r) => setTimeout(r, 150));
  const { slug } = await inbox({ action: 'mark', chat: id, until: soon() }); await inbox({ action: 'unmark', slug });
  k.engine.commitOrQueue([k.createItem('Real', 'user', 'x').path], 'inbox: +1');
  await p; clean();
});

test('a new task from the composer: its model, its attachments’ chat, and its words', async () => {
  const hb = k.getControl().heartbeat, opus = k.ADAPTERS.claude.models.find((m) => m.includes('opus') && m !== hb.model), pending = k.createChat('claude', hb.model, 'high');
  const r = await inbox({ action: 'create', title: 'Look', body: 'b', for: 'koji', remind: soon(), harness: 'claude', model: opus, effort: 'medium', chat: pending.id });
  const x = k.getItem(r.slug).extra;
  assert.deepEqual([x.harness, x.model, x.effort, x.remind], ['claude', opus, 'medium', soon()]);
  assert.deepEqual([k.getChat(pending.id).task, k.getChat(pending.id).title], [r.slug, 'Look']);
  const same = await inbox({ action: 'create', title: 'Default', for: 'koji', harness: hb.harness, model: hb.model, effort: hb.effort });
  assert.equal(k.getItem(same.slug).extra?.model, undefined);
  assert.equal(k.getItem((await inbox({ action: 'create', title: 'Mine', for: 'user', harness: 'claude', model: opus })).slug).extra?.model, undefined);
  assert.deepEqual(k.splitTask('  buy milk '), { title: 'buy milk', body: '' });
  assert.deepEqual(k.splitTask('buy milk\ntwo of them'), { title: 'buy milk', body: 'buy milk\ntwo of them' });
  const long = k.splitTask('word '.repeat(40)); assert.ok(long.title.length <= 90 && long.title.endsWith('word…')); assert.equal(long.body, 'word '.repeat(40).trim());
  assert.equal(k.splitTask('archive/uploads/x/a.png read this').title, 'read this');
  assert.equal(k.splitTask('archive/uploads/x/a.png').title, 'Look at the attached file');
  assert.equal(k.splitTask('  ').title, '');
});
