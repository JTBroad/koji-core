#!/usr/bin/env node
// Main side of a copy's proposal: check a patch from app/propose.mjs without touching this checkout.
//   node app/receive-proposal.mjs <patch>
// 1. Reads the `# base: engine commit <sha>` header and makes a temp worktree there (HEAD, with a note, if it is missing).
// 2. `git apply --check` in it (plain, no autocrlf override: that fails clean patches on Windows).
// 3. Runs library/leakcheck.mjs on the patch (the full check, with the real denylist).
// Prints one summary line, the leak hits (path:line rule, quiet rules not echoed), and the diff stat. Exit 0 = safe to review, 1 = refused.
// Writes nothing to main and applies nothing. Main only: library/ does not ship to copies.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEAKCHECK = path.join(MAIN, 'library', 'leakcheck.mjs');
const patchArg = process.argv[2];
const fail = (m) => { console.error(`receive-proposal: ${m}`); process.exit(1); };
if (!patchArg || patchArg.startsWith('--')) fail('usage: node app/receive-proposal.mjs <patch>');
if (!fs.existsSync(LEAKCHECK)) fail('library/leakcheck.mjs is missing. Run this in the main repo, not in a copy.');
const patchPath = path.resolve(patchArg);
if (!fs.existsSync(patchPath)) fail(`no such file: ${patchArg}`);

const text = fs.readFileSync(patchPath, 'utf8').replace(/\r\n/g, '\n');
const files = [...text.matchAll(/^diff --git a\/(\S+) b\//gm)].map((m) => m[1]);
if (!files.length) fail('not a proposal: no "diff --git" lines in it.');
const source = text.match(/^# base: engine commit ([0-9a-f]{7,40})\b/m)?.[1] ?? null;

const git = (a, cwd = MAIN) => spawnSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'receive-'));
const wt = path.join(tmp, 'tree');
let wtMade = false;
const cleanup = () => {
  if (wtMade) git(['worktree', 'remove', '--force', wt]);
  // Windows can hold a temp file a moment longer (indexer, antivirus). Retry, and never let cleanup change the exit code.
  try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  git(['worktree', 'prune']);
};
process.on('exit', cleanup);

let base = source && git(['cat-file', '-e', `${source}^{commit}`]).status === 0 ? source : 'HEAD';
const notes = [];
if (base === 'HEAD') notes.push(source ? `base commit ${source.slice(0, 7)} is not in this repo, checked against HEAD instead` : 'no "# base:" header, checked against HEAD');
const add = git(['worktree', 'add', '--detach', wt, base]);
if (add.status !== 0) fail(`could not make a temp worktree at ${base}: ${add.stderr.trim()}`);
wtMade = true;

const problems = [];
const apply = git(['apply', '--check', patchPath], wt);
if (apply.status !== 0) problems.push(`does not apply at ${base === 'HEAD' ? 'HEAD' : base.slice(0, 7)}: ${apply.stderr.trim().split('\n').slice(0, 3).join(' | ')}`);

// If it applies at the base, say whether main has moved on in a way that matters.
if (apply.status === 0 && base !== 'HEAD') {
  const moved = git(['diff', '--name-only', base, 'HEAD', '--', ...files]).stdout.trim();
  if (moved) {
    const now = git(['apply', '--check', patchPath]);
    if (now.status !== 0) problems.push(`applies at ${base.slice(0, 7)} but not at HEAD: main changed ${moved.split('\n').join(', ')}`);
    else notes.push('main changed some of these files since the base, but the patch still applies at HEAD');
  }
}

const box = path.join(tmp, 'patch');
fs.mkdirSync(box);
fs.writeFileSync(path.join(box, 'incoming.patch.txt'), text);
const leak = spawnSync(process.execPath, [LEAKCHECK, box], { encoding: 'utf8' });
const leakLines = leak.stdout.split('\n').filter((l) => /^\S+:\d+\s/.test(l)).slice(0, 20);
if (leak.status !== 0) problems.push(`leakcheck ${leak.status === 1 ? 'found hits' : 'could not run'}:${leakLines.length ? '\n    ' + leakLines.join('\n    ') : ' ' + (leak.stderr || leak.stdout).trim()}`);

const stat = git(['apply', '--stat', patchPath]).stdout.trim().split('\n').slice(-1)[0];
console.log(`${problems.length ? 'REFUSED' : 'OK'}: ${files.length} file${files.length > 1 ? 's' : ''} (${files.join(', ')}); ${stat}`);
for (const n of notes) console.log(`note: ${n}`);
for (const p of problems) console.log(`problem: ${p}`);
if (!problems.length) console.log('Applies cleanly and the leak check is clean. Nothing applied. Review the diff, then on main: git apply --3way <patch>.');
process.exit(problems.length ? 1 : 0);
