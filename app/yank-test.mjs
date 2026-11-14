// Checks that sync-engine.mjs skips a yanked release tag and never steps back to an older one (throwaway repos only).
// Usage: node app/yank-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SYNC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sync-engine.mjs');
let bad = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) bad++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yank-sync-'));
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });
const init = (dir) => { fs.mkdirSync(dir, { recursive: true }); git(dir, 'init', '-q', '-b', 'main'); for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(dir, 'config', k, v); };
const commit = (dir, msg) => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); };
try {
  // The source: v0.1.0, v0.1.1, and a yank marker on v0.1.1.
  const src = path.join(tmp, 'src');
  init(src);
  fs.mkdirSync(path.join(src, 'app'));
  fs.writeFileSync(path.join(src, 'app', 'one.mjs'), 'export const v = 0;\n');
  commit(src, 'release v0.1.0'); git(src, 'tag', 'v0.1.0');
  fs.writeFileSync(path.join(src, 'app', 'one.mjs'), 'export const v = 1;\n');
  commit(src, 'release v0.1.1'); git(src, 'tag', 'v0.1.1');
  const url = pathToFileURL(src).href;
  const ls = git(src, 'ls-remote', '--tags', '--refs', '--', src, 'v*').stdout;
  check('before the yank, ls-remote lists v0.1.1', /refs\/tags\/v0\.1\.1$/m.test(ls));
  git(src, 'tag', 'yanked/v0.1.1', 'v0.1.1');
  const ls2 = git(src, 'ls-remote', '--tags', '--refs', '--', src, 'v*').stdout;
  check('the v* pattern also lists the yank marker (no second pattern needed)', /refs\/tags\/yanked\/v0\.1\.1$/m.test(ls2));

  // A copy on a given version, as a repo with .engine-version and a first commit.
  const copy = (name, version) => {
    const dir = path.join(tmp, name);
    init(dir);
    fs.writeFileSync(path.join(dir, '.engine-version'), JSON.stringify({ source: 'abc1234', version, date: '2026-11-01', files: {} }, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), '> Your name is **Koji**\n');
    commit(dir, 'start');
    return dir;
  };
  const sync = (dir, ...a) => spawnSync(process.execPath, [SYNC, url, ...a], { cwd: dir, encoding: 'utf8' });
  const lastJson = (r) => { try { return JSON.parse(r.stdout.trim().split('\n').pop()); } catch { return null; } };

  const bad1 = sync(copy('on-bad', 'v0.1.1'), '--json');
  const j1 = lastJson(bad1);
  check('a copy on the yanked v0.1.1 is told "up to date", not stepped back to v0.1.0', bad1.status === 0 && j1?.behind === false && j1?.version === 'v0.1.0');
  const plain = sync(copy('on-bad2', 'v0.1.1'));
  check('the plain report says nothing was changed', plain.status === 0 && /up to date/.test(plain.stdout) && /Nothing was changed/.test(plain.stdout));

  const old = sync(copy('on-old', 'v0.1.0'), '--json');
  const j2 = lastJson(old);
  check('a copy on v0.1.0 is offered v0.1.0, not the yanked v0.1.1', old.status === 0 && j2?.version === 'v0.1.0');

  // Everything yanked: never fall back to the default branch.
  git(src, 'tag', 'yanked/v0.1.0', 'v0.1.0');
  const none = lastJson(sync(copy('on-none', 'v0.1.0'), '--json'));
  check('with every release yanked the copy is up to date, and the default branch is not used', none?.behind === false && !none?.version);
} finally { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }); }
if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('all passed');
