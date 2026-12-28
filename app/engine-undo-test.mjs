// Checks sync-engine.mjs --undo and what's new in its dry run, on throwaway repos: update, write a note, undo.
// Usage: node app/engine-undo-test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decide } from './auto-update.mjs';

const SYNC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sync-engine.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-undo-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };
const init = (dir) => { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q', '-b', 'main'); for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(dir, 'config', k, v); };
const put = (dir, f, text) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); };
const get = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
const save = (dir, msg) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); };

const src = path.join(tmp, 'src');
init(src);
const BODY = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const release = (v, line, notes) => { put(src, 'app/one.mjs', BODY.map((l, i) => (i === 0 ? line : l)).join('\n') + '\n'); put(src, 'app/whats-new.md', notes); put(src, 'AGENTS.md', '# You are Koji\n\nHi.\n'); save(src, `release ${v}`); git(src, 'tag', v); };
release('v0.1.0', 'zero', '## v0.1.0\n- **Start.**\n');
const url = pathToFileURL(src).href;

const made = path.join(tmp, 'made');
git(tmp, 'clone', '-q', '-c', 'core.autocrlf=false', src, made); // like a clone of the base repo
const copy = (name) => {
  const dir = path.join(tmp, name);
  fs.cpSync(made, dir, { recursive: true });
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(dir, 'config', k, v);
  put(dir, '.engine-version', JSON.stringify({ source: git(src, 'rev-parse', 'v0.1.0'), url, version: 'v0.1.0' }));
  put(dir, 'AGENTS.md', '# You are Max\n\n> Your name is **Max**.\n\nHi.\n');
  put(dir, '.gitignore', 'state/\n');
  save(dir, 'onboarding: Max');
  return dir;
};
const run = (dir, ...a) => spawnSync(process.execPath, [SYNC, ...a], { cwd: dir, encoding: 'utf8' });
const dry = (dir) => { const r = run(dir, url, '--json'); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout.trim().split('\n').pop()); };
const auto = (dir) => { try { return JSON.parse(get(dir, 'state/engine-auto.json')); } catch { return {}; } };

const a = copy('a'), b = copy('b'), c = copy('c'), d = copy('d');
release('v0.2.0', 'TWO', '## v0.2.0 (important)\n- **Two:** ask Koji.\n\n## v0.1.0\n- **Start.**\n');

test('nothing to undo yet: says so', () => {
  const r = run(a, '--undo');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /No update to undo/);
});

test('the dry run carries the notes, in the copy\'s name, and the urgent mark', () => {
  const j = dry(a);
  assert.deepEqual(j.notes, [{ version: 'v0.2.0', priority: 'important', text: '- **Two:** ask Max.' }]);
  assert.equal(j.priority, 'important');
  assert.equal(j.undone, undefined);
  assert.match(run(a, url).stdout, /What's new:\n- \*\*Two:\*\* ask Max\./);
});

test('undo takes back the update, not the note written after it', () => {
  assert.equal(run(a, url, '--apply').status, 0);
  assert.match(get(a, 'app/one.mjs'), /^TWO/);
  put(a, 'memory/note.md', 'kept'); save(a, 'memory: a note');
  put(a, 'memory/draft.md', 'not committed'); // a half-written note is no reason to refuse
  const r = run(a, '--undo');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Undid v0\.2\.0, back on v0\.1\.0/);
  assert.match(get(a, 'app/one.mjs'), /^zero/);
  assert.equal(get(a, 'memory/note.md'), 'kept');
  assert.equal(get(a, 'memory/draft.md'), 'not committed');
  assert.match(run(a, '--undo').stderr, /already undone/);
});

test('it stays undone, for this updater and for an older one, until a newer version', () => {
  const j = dry(a);
  assert.ok(j.behind && j.undone);
  assert.equal(decide(j, {}).apply, false);
  const { undone, ...old } = j; // an older updater never heard of it
  assert.equal(decide(old, auto(a)).apply, false);
  release('v0.3.0', 'THREE', '## v0.3.0\n- **Three.**\n\n## v0.2.0 (important)\n- **Two:** ask Koji.\n');
  const next = dry(a);
  assert.equal(next.undone, undefined);
  assert.equal(decide(next, auto(a)).apply, true);
  assert.deepEqual(next.notes.map((n) => n.version), ['v0.3.0', 'v0.2.0']);
});

test('applying by hand brings an undone version back, and it can be undone again', () => {
  assert.equal(run(a, url, '--apply').status, 0);
  assert.equal(run(a, '--undo').status, 0);
  assert.equal(run(a, url, '--apply').status, 0);
  assert.match(get(a, 'app/one.mjs'), /^THREE/);
  assert.equal(dry(a).behind, false);
  assert.equal(run(a, '--undo').status, 0);
  assert.match(get(a, 'app/one.mjs'), /^zero/);
});

test('later work elsewhere in the same file survives an undo', () => {
  assert.equal(run(b, url, '--apply').status, 0);
  put(b, 'app/one.mjs', get(b, 'app/one.mjs').replace('eight', 'EIGHT, mine')); save(b, 'my edit');
  const r = run(b, '--undo');
  assert.equal(r.status, 0, r.stderr);
  assert.match(get(b, 'app/one.mjs'), /^zero[\s\S]*EIGHT, mine/);
});

test('later work on the same lines stops the undo, and nothing changes', () => {
  assert.equal(run(c, url, '--apply').status, 0);
  put(c, 'app/one.mjs', get(c, 'app/one.mjs').replace('THREE', 'mine')); save(c, 'my edit');
  const head = git(c, 'rev-parse', 'HEAD');
  const r = run(c, '--undo');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /changed again after the update[\s\S]*app\/one\.mjs[\s\S]*Nothing was changed/);
  assert.equal(git(c, 'rev-parse', 'HEAD'), head);
  assert.equal(git(c, 'status', '--porcelain'), '');
  assert.equal(auto(c).failedRev, undefined);
});

test('unsaved engine edits stop it too', () => {
  put(c, 'app/one.mjs', 'half done');
  assert.match(run(c, '--undo').stderr, /Uncommitted changes in engine files/);
  assert.equal(get(c, 'app/one.mjs'), 'half done');
});

test('an inbox item the update filed, answered since, stays as it is', () => {
  put(d, 'app/one.mjs', get(d, 'app/one.mjs').replace('zero', 'clash')); save(d, 'my edit');
  assert.equal(run(d, url, '--apply').status, 0);
  const item = fs.readdirSync(path.join(d, 'inbox')).find((f) => f.startsWith('engine-conflict-'));
  put(d, `inbox/${item}`, get(d, `inbox/${item}`).replace('status: open', 'status: done')); save(d, 'inbox: done');
  const r = run(d, '--undo');
  assert.equal(r.status, 0, r.stderr);
  assert.match(get(d, `inbox/${item}`), /status: done/);
  assert.match(get(d, 'app/one.mjs'), /^clash/);
  assert.equal(git(d, 'status', '--porcelain'), '');
});

test('a removed file that was edited here, or brought back, stays through later updates', () => {
  const s = path.join(tmp, 'src2');
  init(s);
  const rel = (v, files) => { for (const [f, t] of Object.entries(files)) t === null ? fs.rmSync(path.join(s, f)) : put(s, f, t); save(s, v); };
  rel('one', { 'app/edited.mjs': 'a\n', 'app/back.mjs': 'b\n', 'app/plain.mjs': 'c\n', 'app/one.mjs': '1\n' });
  const dir = path.join(tmp, 'e');
  git(tmp, 'clone', '-q', '-c', 'core.autocrlf=false', s, dir);
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(dir, 'config', k, v);
  put(dir, '.engine-version', JSON.stringify({ source: git(s, 'rev-parse', 'HEAD'), url: pathToFileURL(s).href }));
  save(dir, 'a copy');
  put(dir, 'app/edited.mjs', 'mine\n'); save(dir, 'my edit');
  const sync = () => { const r = run(dir, pathToFileURL(s).href, '--apply'); assert.equal(r.status, 0, r.stderr); };
  const has = (f) => fs.existsSync(path.join(dir, f));
  rel('two', { 'app/edited.mjs': null, 'app/back.mjs': null, 'app/plain.mjs': null });
  sync();
  assert.deepEqual(['app/edited.mjs', 'app/back.mjs', 'app/plain.mjs'].map(has), [true, false, false]);
  put(dir, 'app/back.mjs', 'b\n'); save(dir, 'bring it back');
  for (const v of ['2', '3']) { rel(v, { 'app/one.mjs': v + '\n' }); sync(); }
  assert.deepEqual(['app/edited.mjs', 'app/back.mjs', 'app/plain.mjs'].map(has), [true, true, false]);
});
