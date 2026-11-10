// Checks app/propose.mjs and app/leakscan.mjs on a scratch copy (named Testbot) made from this repo's HEAD.
// The patch is then applied (git apply --check, then for real) to the files as main had them at the copy's `source` commit.
// Usage: node app/propose-test.mjs        Needs git and node only. Everything happens in a temp folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { renameFor } from './engine.mjs';

const APP = path.dirname(fileURLToPath(import.meta.url));
const MAIN = path.resolve(APP, '..');
let bad = 0;
const check = (name, ok, more = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : more ? `\n     ${more}` : ''}`); if (!ok) bad++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'propose-test-'));
const bot = path.join(tmp, 'bot');
const run = (cmd, a, cwd, o = {}) => spawnSync(cmd, a, { cwd, encoding: 'utf8', ...o });
const g = (a, cwd = bot) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd, encoding: 'utf8' });
const propose = (...a) => run('node', [path.join(APP, 'propose.mjs'), ...a], bot);
const read = (f) => fs.readFileSync(path.join(bot, f), 'utf8');
const write = (f, t) => { fs.mkdirSync(path.dirname(path.join(bot, f)), { recursive: true }); fs.writeFileSync(path.join(bot, f), t); };
const commit = (m) => { g(['add', '-A']); g(['commit', '-q', '-m', m]); };

try {
  // A copy, renamed to Testbot the way onboarding does it (AGENTS.md, README, APP.md and the skills).
  const mk = run('node', [path.join(APP, 'new-instance.mjs'), bot], MAIN);
  check('scratch copy made', mk.status === 0, mk.stderr);
  const src = JSON.parse(read('.engine-version')).source;
  const walk = (d) => fs.readdirSync(path.join(bot, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  for (const f of ['AGENTS.md', 'APP.md', 'README.md', ...walk('.claude/skills')]) if (fs.existsSync(path.join(bot, f))) write(f, renameFor(f, read(f), 'Testbot'));
  g(['init', '-q']); commit('copy');

  const r0 = propose();
  check('unedited copy: "Nothing to propose", exit 0', r0.status === 0 && /Nothing to propose/.test(r0.stdout), r0.stdout + r0.stderr);

  // Real edits: a skill (renamed file, so it says Testbot), an app file, and a new app file.
  const skill = '.claude/skills/memory/SKILL.md';
  write(skill, read(skill) + '\nTestbot added this line about the proposal test.\n');
  const appFile = 'app/engine.mjs';
  write(appFile, read(appFile) + '\n// proposal-test edit\n');
  write('app/brand-new.mjs', '// a new engine file\nexport const x = 1;\n');
  const dirty = propose();
  check('uncommitted engine edits: refused', dirty.status === 1 && /Uncommitted/.test(dirty.stderr), dirty.stdout + dirty.stderr);
  commit('edits');
  write('inbox/mine.md', 'private inbox note\n'); // never an engine file

  const r1 = propose();
  const patchFile = path.join(bot, 'state', `proposal-${new Date().toISOString().slice(0, 10)}.patch`);
  check('edits: exit 0 and a patch written', r1.status === 0 && fs.existsSync(patchFile), r1.stdout + r1.stderr);
  const patch = fs.existsSync(patchFile) ? fs.readFileSync(patchFile, 'utf8') : '';
  check('patch lists all 3 files, not the inbox note', patch.includes(`b/${skill}`) && patch.includes(`b/${appFile}`) && patch.includes('b/app/brand-new.mjs') && !patch.includes('inbox/'));
  check('header names the source commit', patch.includes(`# base: engine commit ${src}`));
  check('the copy name is gone from the patch', !/Testbot/.test(patch), patch.split('\n').filter((l) => /Testbot/.test(l)).join('\n'));
  check('the engine word is back ("Koji added this line")', patch.includes('+Koji added this line about the proposal test.'));
  check('patch has no machine path or this temp folder', !patch.includes(tmp) && !/[A-Za-z]:[\\/]Users/.test(patch));

  // Apply to the files as main had them at `source`.
  const apply = (p, files) => {
    const dir = fs.mkdtempSync(path.join(tmp, 'main-'));
    for (const f of files) {
      const r = spawnSync('git', ['show', `${src}:${f}`], { cwd: MAIN, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
      if (r.status === 0) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), r.stdout); }
    }
    const chk = run('git', ['apply', '--check', p], dir);
    const real = chk.status === 0 ? run('git', ['apply', p], dir) : chk;
    return { dir, chk, real };
  };
  const a = apply(patchFile, [skill, appFile]);
  check('applies cleanly to main at the source commit (git apply --check)', a.chk.status === 0, a.chk.stderr);
  check('applied for real, and the line is there with "Koji"', a.real.status === 0 && fs.readFileSync(path.join(a.dir, skill), 'utf8').includes('Koji added this line') && fs.existsSync(path.join(a.dir, 'app/brand-new.mjs')), a.real.stderr);

  // Main has moved on: the patch must still check against the current HEAD when the touched lines are untouched.
  const head = g(['rev-parse', 'HEAD'], MAIN).trim();
  if (head !== src) {
    const h = run('git', ['diff', '--stat', src, head, '--', skill, appFile], MAIN).stdout.trim();
    console.log(`note: main moved ${src.slice(0, 7)} -> ${head.slice(0, 7)}${h ? '; touched files differ, so a conflict is possible' : ''}`);
  }

  // --files picks
  fs.rmSync(patchFile);
  const r2 = propose('--files', skill);
  const p2 = fs.existsSync(patchFile) ? fs.readFileSync(patchFile, 'utf8') : '';
  check('--files: only the named file travels', r2.status === 0 && p2.includes(`b/${skill}`) && !p2.includes(appFile), r2.stdout + r2.stderr);
  const picked = path.join(tmp, 'picked.patch');
  const r2o = propose('--files', skill, '--out', picked);
  check('--files then --out: the out path is not taken for a file', r2o.status === 0 && fs.existsSync(picked) && !fs.readFileSync(picked, 'utf8').includes(appFile), r2o.stdout + r2o.stderr);
  const r2b = propose('--files', 'memory/x.md');
  check('--files with a non-engine file: refused', r2b.status === 1, r2b.stdout + r2b.stderr);

  // Leak scan: a word from the copy's own denylist, then a machine path, then a secret.
  fs.rmSync(patchFile);
  write('state/proposal-denylist.txt', '# mine\nzebrafruit\n');
  write(skill, read(skill) + '\nThe zebrafruit tree is in the garden.\n');
  commit('plant denylist word');
  const r3 = propose();
  check('denylist word: exit 1, names the file and line, no patch left', r3.status === 1 && r3.stderr.includes(`${skill}:`) && r3.stderr.includes('denylist') && !fs.existsSync(patchFile), r3.stdout + r3.stderr);
  write(skill, read(skill).replace('The zebrafruit tree is in the garden.\n', `See ${['C:', 'Users', 'somebody'].join('\\')}\\notes.txt for more.\n`)); // built in pieces so this file passes leakcheck
  commit('plant machine path');
  const r4 = propose();
  check('machine path: refused', r4.status === 1 && r4.stderr.includes('machine-path') && !fs.existsSync(patchFile), r4.stdout + r4.stderr);
  write(skill, read(skill).replace(/See C:.*\n/, `key = ghp_${'a1B2c3D4e5'.repeat(4)}\n`));
  commit('plant secret');
  const r5 = propose();
  check('secret: refused, token not echoed', r5.status === 1 && /secret/.test(r5.stderr) && !r5.stderr.includes('a1B2c3D4e5'), r5.stdout + r5.stderr);
  write(skill, read(skill).replace(/key = .*\n/, ''));
  commit('clean again');
  const r6 = propose();
  check('after fixing, the patch is written again', r6.status === 0 && fs.existsSync(patchFile), r6.stdout + r6.stderr);

  // Main side: app/receive-proposal.mjs checks the patch in a temp worktree and never touches this checkout.
  const recv = (p) => run('node', [path.join(APP, 'receive-proposal.mjs'), p], MAIN);
  const headBefore = g(['status', '--porcelain'], MAIN);
  const good = recv(patchFile);
  check('receive: the real patch is accepted', good.status === 0 && /^OK: 3 files/.test(good.stdout), good.stdout + good.stderr);
  const sane = fs.readFileSync(patchFile, 'utf8');
  const stale = path.join(tmp, 'stale.patch');
  fs.writeFileSync(stale, sane.replace(/^ (.+)$/m, ' this context line is not in main'));
  const rs = recv(stale);
  check('receive: a patch that does not apply is refused with a reason', rs.status === 1 && /problem: does not apply/.test(rs.stdout), rs.stdout + rs.stderr);
  const dirtyPatch = path.join(tmp, 'dirty.patch');
  fs.writeFileSync(dirtyPatch, sane.replace('+// proposal-test edit', `+// see ${['C:', 'Users', 'somebody'].join('\\')}\\notes.txt`));
  const rd = recv(dirtyPatch);
  check('receive: a leak the copy could not catch is refused, hit named', rd.status === 1 && /leakcheck found hits/.test(rd.stdout) && /incoming\.patch\.txt:\d+/.test(rd.stdout), rd.stdout + rd.stderr);
  const gone = path.join(tmp, 'gone.patch');
  fs.writeFileSync(gone, sane.replace(/^# base: engine commit .*$/m, '# base: engine commit 0000000000000000000000000000000000000000'));
  const rg = recv(gone);
  check('receive: a missing base commit falls back to HEAD with a note', /note: base commit 0000000/.test(rg.stdout), rg.stdout + rg.stderr);
  check('receive: no half-made worktree or change left in main', !/receive-/.test(g(['worktree', 'list'], MAIN)) && g(['status', '--porcelain'], MAIN) === headBefore);

  // Conflict: a memory-note patch fits its base commit, but main has since edited the same lines.
  // Runs in a tiny throwaway "main" so no commit is made in the real one.
  const mini = path.join(tmp, 'mini');
  const mg = (a) => g(a, mini);
  for (const f of ['app/receive-proposal.mjs', 'app/engine.mjs', 'library/leakcheck.mjs']) {
    fs.mkdirSync(path.dirname(path.join(mini, f)), { recursive: true });
    fs.copyFileSync(path.join(MAIN, f), path.join(mini, f));
  }
  fs.writeFileSync(path.join(mini, 'library', 'denylist.txt'), 'zzz-not-a-real-term\n');
  const note = path.join(mini, 'memory', 'topic.md');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  fs.writeFileSync(note, '# Topic\n\nfact: A\nother line\n');
  mg(['init', '-q']); mg(['add', '-A']); mg(['commit', '-q', '-m', 'base']);
  const baseSha = mg(['rev-parse', 'HEAD']).trim();
  fs.writeFileSync(note, '# Topic\n\nfact: B (from the copy)\nother line\n');
  const memPatch = path.join(tmp, 'memory.patch');
  fs.writeFileSync(memPatch, `# base: engine commit ${baseSha}\n` + mg(['diff']).replace(/\r\n/g, '\n'));
  mg(['checkout', '-q', '--', 'memory/topic.md']);
  fs.writeFileSync(note, '# Topic\n\nfact: C (main moved on)\nother line\n');
  mg(['commit', '-q', '-am', 'main edits the same line']);
  const mainText = fs.readFileSync(note, 'utf8');
  const rm = run('node', [path.join(mini, 'app', 'receive-proposal.mjs'), memPatch], mini);
  check('receive: a memory patch that conflicts with main is refused, not applied', rm.status === 1 && /^REFUSED: 1 file \(memory\/topic\.md\)/.test(rm.stdout) && /problem: applies at [0-9a-f]{7} but not at HEAD: main changed memory\/topic\.md/.test(rm.stdout), rm.stdout + rm.stderr);
  check('receive: the conflicting note in main is untouched', fs.readFileSync(note, 'utf8') === mainText && mg(['status', '--porcelain']) === '' && !/receive-/.test(mg(['worktree', 'list'])), mg(['status', '--porcelain']));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `\n${bad} check(s) failed.` : '\nAll checks passed.');
process.exit(bad ? 1 : 0);
