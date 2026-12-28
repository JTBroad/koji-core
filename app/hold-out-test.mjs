// The hold-out list: what stays home from a release, and the ! lines that ship something after all.
// Run: node app/hold-out-test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listFiles } from './engine.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-hold-test-'));
try {
  const put = (f, text) => {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, f), text);
  };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: tmp });
  put('library/hold-out.txt', '# c\napp/x/\n!app/x/keep/\napp/x/keep/local.md\n');
  for (const f of ['app/a.mjs', 'app/x/new.mjs', 'app/x/keep/a.md', 'app/x/keep/local.md']) put(f, 'x');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 't');
  assert.deepEqual(listFiles(tmp).engine.sort(), ['app/a.mjs', 'app/x/keep/a.md']);
  console.log('pass the last matching line wins, and anything new in a held folder stays home');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
