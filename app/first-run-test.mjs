// Test what a new copy gets before its first start (first-run.mjs). Run: node app/first-run-test.mjs
// Throwaway folders and a throwaway git config, so the real repo and git settings are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { firstRun } from './first-run.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'first-run-test-'));
const config = path.join(tmp, 'gitconfig');
process.env.GIT_CONFIG_GLOBAL = config;
process.env.GIT_CONFIG_NOSYSTEM = '1';
const named = () => fs.writeFileSync(config, '[user]\n\tname = Test\n\temail = test@example.com\n');
const unnamed = () => fs.writeFileSync(config, '[user]\n\tuseConfigOnly = true\n');

/** A zip-style copy: the files firstRun looks at, no .git and no link. */
function copy(name) {
  const home = path.join(tmp, name);
  const files = { 'app/up.mjs': '', '.claude/skills/x/SKILL.md': 'name: x', '.gitignore': '.agents/skills\nstate/\n', 'state/auth.json': '{}' };
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.join(home, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(home, f), text);
  }
  return home;
}
const git = (home, ...args) => execFileSync('git', args, { cwd: home, encoding: 'utf8' }).trim();
const linked = (home) => fs.existsSync(path.join(home, '.agents', 'skills', 'x', 'SKILL.md'));

test('a zip copy gets the skills link and one commit, without state/', () => {
  named();
  const home = copy('zip');
  firstRun(home);
  firstRun(home); // safe to run again
  assert.ok(linked(home));
  assert.equal(git(home, 'rev-list', '--count', 'HEAD'), '1');
  assert.equal(git(home, 'ls-files', 'state', '.agents'), '');
});

test('a moved folder gets its link remade', () => {
  named();
  const home = copy('before');
  firstRun(home);
  const moved = path.join(tmp, 'after');
  fs.renameSync(home, moved);
  firstRun(moved);
  assert.ok(linked(moved));
});

test('no git name: no half-made repo, and the next run finishes the job', () => {
  unnamed();
  const home = copy('unnamed');
  firstRun(home);
  assert.ok(!fs.existsSync(path.join(home, '.git')));
  named();
  firstRun(home);
  assert.equal(git(home, 'rev-list', '--count', 'HEAD'), '1');
});

test('leaves alone what is already there', () => {
  named();
  const home = copy('own');
  fs.mkdirSync(path.join(home, '.agents', 'skills'), { recursive: true });
  fs.writeFileSync(path.join(home, '.git'), 'gitdir: elsewhere'); // a git worktree
  firstRun(home);
  assert.ok(!linked(home));
  assert.equal(fs.readFileSync(path.join(home, '.git'), 'utf8'), 'gitdir: elsewhere');
});

test('a data folder gets nothing', () => {
  const home = path.join(tmp, 'data');
  fs.mkdirSync(home);
  firstRun(home);
  assert.deepEqual(fs.readdirSync(home), []);
});
