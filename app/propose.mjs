#!/usr/bin/env node
// Turn a copy's engine edits into one patch the main Koji can apply. Run it inside the copy:
//   node app/propose.mjs [--files a b ...] [--out <file>]
//   node app/propose.mjs --branch <name> [--files a b ...] [-m "what it adds"]     (for a pull request, see the end)
// Writes state/proposal-<date>.patch (or --out): only engine files (app/engine.mjs), in the engine's own words ("Koji", not
// this copy's name), as a diff against the text this copy last got from upstream (.engine-version, .engine-base/).
// Then runs app/leakscan.mjs over every file and the patch. Any hit: no patch is left, each hit is printed, exit 1.
// Nothing is sent and nothing leaves this folder. The owner reads the patch and sends it by hand.
// Main side: `git apply --check <patch>` on a checkout of the `source` commit in the header, then review.
// --branch <name> also makes a local branch for a pull request to the base repo: it starts at the base repo's own commit
// (the release this copy last took, else where this clone left origin's main), and gets the same patch as one commit.
// So it holds no memory, no inbox, and none of this copy's history. Nothing is pushed: the two commands to do that are printed.
// It needs a clone of the base repo (a zip copy has no base commit to branch from; send the patch file instead).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { isEngine, isRenamed, renameFor, renameText, ENGINE_NOTE } from './engine.mjs';
import { loadDenylist, scanFile } from './leakscan.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.indexOf(n);
const filesAt = flag('--files');
const afterFiles = args.slice(filesAt + 1);
const nextFlag = afterFiles.findIndex((a) => a.startsWith('--')); // --files ends at the next flag, so --out's value isn't taken for a file
const only = filesAt < 0 ? null : (nextFlag < 0 ? afterFiles : afterFiles.slice(0, nextFlag)).map((a) => a.replace(/\\/g, '/'));
const outAt = flag('--out');
const branchAt = flag('--branch');
const branch = branchAt < 0 ? null : args[branchAt + 1];
const msgAt = flag('-m');
if (branchAt >= 0 && (!branch || branch.startsWith('-'))) { console.error('--branch needs a name, e.g. --branch add-weather-skill'); process.exit(1); }
const COPY = process.cwd();
const abs = (f) => path.join(COPY, f);
const git = (a, o = {}) => execFileSync('git', a, { cwd: COPY, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024, ...o });
const fail = (m, code = 1) => { console.error(m); process.exit(code); };
const norm = (b) => b.toString('utf8').replace(/\r\n/g, '\n');
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

if (!fs.existsSync(abs('.engine-version'))) fail('No .engine-version here. Run this inside a copy made by new-instance.mjs.');
try { git(['rev-parse', '--git-dir']); } catch { fail('This copy is not a git repo, so a proposal could not be checked against its history.'); }
const ver = JSON.parse(fs.readFileSync(abs('.engine-version'), 'utf8'));
const name = fs.existsSync(abs('AGENTS.md')) ? (fs.readFileSync(abs('AGENTS.md'), 'utf8').match(/> Your name is \*\*([^*]+)\*\*/)?.[1] ?? 'Koji') : 'Koji';

const tracked = git(['ls-files']).split('\n').filter((f) => f && isEngine(f));
const dirty = git(['status', '--porcelain', '--', ...tracked.length ? tracked : ['app']]).trim();
if (dirty) fail('Uncommitted changes in engine files. Commit them first, so the proposal matches your history:\n' + dirty);
if (only) for (const f of only) if (!tracked.includes(f)) fail(`--files: ${f} is not a tracked engine file here.`);

// ---- Same base logic as app/sync-engine.mjs: what this copy last got from upstream, in this copy's name ----
const baseRev = git(['log', '-1', '--format=%H', '--', '.engine-version']).trim();
const stored = (f) => (fs.existsSync(abs(`.engine-base/${f}`)) ? norm(fs.readFileSync(abs(`.engine-base/${f}`))) : null);
/** Every tracked engine file as it was at baseRev, read with one git call (one call per file took 8 s). */
let baseTexts = null;
function readBaseTexts() {
  const buf = git(['cat-file', '--batch'], { encoding: 'buffer', input: Buffer.from(tracked.map((f) => `${baseRev}:${f}\n`).join('')), stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 512 * 1024 * 1024 });
  const texts = new Map();
  let at = 0;
  for (const f of tracked) { // answers come in the order asked: "<id> blob <size>\n<bytes>\n", or "<name> missing\n"
    const eol = buf.indexOf(10, at);
    const m = buf.toString('utf8', at, eol).match(/^[0-9a-f]+ (\w+) (\d+)$/);
    at = eol + 1;
    if (!m) continue;
    if (m[1] === 'blob') texts.set(f, norm(buf.subarray(at, at + Number(m[2]))));
    at += Number(m[2]) + 1;
  }
  return texts;
}
const atBaseRev = (f) => { baseTexts ??= readBaseTexts(); const t = baseTexts.get(f); return t == null ? null : renameFor(f, t, name); };
/** {text} = base text, {text: null} = new file here, {unknown} = was upstream's but no base text kept. */
function baseOf(f, ours) {
  if (!ver.files) { const t = atBaseRev(f); return t == null ? { text: null } : { text: t }; }
  const hash = ver.files[f];
  if (!hash) return { text: null };
  if (sha(ours) === hash) return { same: true };
  const s = stored(f);
  if (s != null && sha(s) === hash) return { text: s };
  const r = atBaseRev(f);
  if (r != null && sha(r) === hash) return { text: r };
  return { unknown: true };
}

/** Put the engine's own name back: this copy's name becomes "Koji" again (the reverse of renameFor). */
function engineWords(f, s) {
  if (name === 'Koji' || !isRenamed(f)) return s;
  const noNote = f === 'AGENTS.md' ? s.replace(`\n${ENGINE_NOTE(name)}\n`, '') : s;
  return renameText(noNote, name, 'Koji');
}

const picks = [], skipped = [];
for (const f of only ?? tracked) {
  const ours = renameFor(f, norm(fs.readFileSync(abs(f))), name);
  const b = baseOf(f, ours);
  if (b.same || (b.text != null && b.text === ours)) continue;
  if (b.unknown) { skipped.push(`${f} (edited, but no base text was kept, so a diff isn't possible)`); continue; }
  picks.push({ f, ours: engineWords(f, ours), base: b.text == null ? null : engineWords(f, b.text) });
}
if (!picks.length) { console.log('Nothing to propose: no engine file here differs from what upstream gave you.' + (skipped.length ? '\nSkipped:\n  ' + skipped.join('\n  ') : '')); process.exit(0); }

// ---- Build the diff in a scratch repo: commit the base texts, drop in ours, ask git for the patch ----
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'propose-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const tg = (a) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'user.name=p', '-c', 'user.email=p@p', ...a], { cwd: tmp, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), t); };
tg(['init', '-q']);
for (const p of picks) if (p.base != null) put(p.f, p.base);
fs.writeFileSync(path.join(tmp, '.keep'), '');
tg(['add', '-A']); tg(['commit', '-q', '-m', 'base']);
for (const p of picks) put(p.f, p.ours);
tg(['add', '-A']);
const diff = tg(['diff', '--cached', '--no-color', '--', ...picks.map((p) => p.f)]);
const stat = tg(['diff', '--cached', '--shortstat', '--', ...picks.map((p) => p.f)]).trim();

const header = [
  `# Proposal from a Koji copy. Apply on the main repo with: git apply --check <this file>, then git apply.`,
  `# base: engine commit ${ver.source ?? 'unknown'} (what this copy last synced from)`,
  `# date: ${new Date().toISOString().slice(0, 10)}`,
  `# files: ${picks.map((p) => p.f).join(', ')}`,
  `# summary:${stat.replace(/^/, ' ')}`,
  '',
].join('\n');

// ---- Leak scan: every proposed file as it will be read, then the whole patch text ----
const { deny, own } = loadDenylist(abs('state/proposal-denylist.txt'), COPY);
const hits = [...picks.flatMap((p) => scanFile(p.f, p.ours, deny)), ...scanFile('<patch header>', header, deny)];
if (hits.length) {
  for (const h of hits.slice(0, 50)) console.error(`${h.path}:${h.line}  ${h.rule}${h.text ? `  ${h.text}` : ''}`);
  fail(`leakscan: ${hits.length} hit(s). No patch written. Fix the file(s) and run again.`);
}

const out = path.resolve(COPY, outAt < 0 ? `state/proposal-${new Date().toISOString().slice(0, 10)}.patch` : args[outAt + 1]);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, header + diff);
console.log(`${picks.length} file${picks.length > 1 ? 's' : ''},${stat.replace(/^\d+ files? changed,/, '')}. Clean (${own ? `built-in rules + your ${own} denylist entries` : 'built-in rules only; no state/proposal-denylist.txt'}).`);
for (const s of skipped) console.log(`skipped: ${s}`);
if (!branch) { console.log(`Send: ${path.relative(COPY, out).replace(/\\/g, '/')}`); process.exit(0); }

// ---- --branch: the same patch as one commit on a branch that starts at the base repo's commit ----
const ok = (a) => { try { return git(a).trim(); } catch { return null; } };
if (ok(['check-ref-format', '--branch', branch]) == null) fail(`--branch: "${branch}" is not a valid branch name.`);
if (ok(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])) fail(`A branch named ${branch} already exists here. Pick another name, or delete it: git branch -D ${branch}`);
const remote = ok(['remote'])?.split('\n')[0] || null;
if (remote && ver.version) ok(['fetch', '--quiet', remote, 'tag', ver.version]); // make sure the release this copy took is here
const isCommit = (r) => r && ok(['cat-file', '-e', `${r}^{commit}`]) != null;
const start = [ver.source, ver.version && `refs/tags/${ver.version}`, remote && ok(['merge-base', 'HEAD', `${remote}/HEAD`]), remote && ok(['merge-base', 'HEAD', `${remote}/main`])].find(isCommit);
if (!start) fail(`The patch is written (${path.relative(COPY, out).replace(/\\/g, '/')}), but no branch was made: this folder has no commit from the base repo to start from.\nA pull request needs a clone of the base repo. Send the patch file instead.`);
const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'propose-branch-'));
const inWt = (a) => execFileSync('git', a, { cwd: wt, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const dropWt = (keepBranch) => { ok(['worktree', 'remove', '--force', wt]); fs.rmSync(wt, { recursive: true, force: true }); ok(['worktree', 'prune']); if (!keepBranch) ok(['branch', '-D', branch]); };
try { git(['worktree', 'add', '--quiet', '-b', branch, wt, start]); } catch (e) { fs.rmSync(wt, { recursive: true, force: true }); fail(`Could not make the branch: ${String(e.stderr || e.message).trim().split('\n').pop()}`); }
try {
  inWt(['apply', '--index', '--whitespace=nowarn', out]);
  const msg = msgAt >= 0 && args[msgAt + 1] ? args[msgAt + 1] : `Proposal: ${picks.map((p) => p.f).slice(0, 3).join(', ')}${picks.length > 3 ? ` and ${picks.length - 3} more` : ''}`;
  inWt(['commit', '--quiet', '-m', msg]);
} catch (e) {
  dropWt(false);
  fail(`The patch is written, but it does not apply on the base repo's commit ${start.slice(0, 7)}, so no branch was made:\n${String(e.stderr || e.message).trim().split('\n').slice(0, 3).join('\n')}\nTake the latest update first (the Engine card), then run this again.`);
}
dropWt(true);
console.log(`Branch ${branch}: one commit on top of ${start.slice(0, 7)}, only the ${picks.length} file${picks.length > 1 ? 's' : ''} above. Read it: git show ${branch}`);
console.log('It carries your git name and email, like any commit. To open the pull request, push only this branch to your fork of the base repo:');
console.log(`  git push <your-fork-remote> ${branch}\n  gh pr create --repo <base-owner>/<base-repo> --head <you>:${branch} --fill\nNever push your main branch there: it holds your notes. START-HERE.md has the steps.`);
