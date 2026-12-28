#!/usr/bin/env node
// Pass Koji's latest engine to a copy, keeping the copy's own edits. Run it inside the copy:
//   node app/sync-engine.mjs <git-url-or-Koji-folder-or-bundle> [--apply]
//   node app/sync-engine.mjs --resolve <path> mine|theirs      (finish one conflict, see below)
//   node app/sync-engine.mjs --undo                            (take back the last update, see below)
// Dry run by default: prints what would happen. --apply writes it as one commit, "engine sync <rev>", so --undo takes it back.
// Then it builds app/ into a temp folder. If the build fails, the sync is reverted and an inbox item says why (--no-check skips this).
// Per engine file, with base = what the copy last got from upstream, ours = the copy now, theirs = incoming
// (all renamed to this copy's name first, see app/engine.mjs):
//   ours = base: take theirs | theirs = base: skip | both changed: git merge-file, else keep ours and save the incoming
//   as .engine-conflicts/<path> plus an inbox item for the copy's agent | removed upstream: delete only if ours = base.
// A git URL (https://, ssh://, git@host:, file://) is shallow-cloned to a temp folder, used like a Koji folder, then deleted.
// If the repo has release tags (v0.1.0, v0.2.0, ...), the newest tag is what's cloned; with none, its default branch.
// .engine-version keeps the URL as `url` text (any user:token@ removed) and the tag as `version`.
// Never touches seed files, memory, inbox (apart from the conflict and seed items), or files the source doesn't list.
// Seed files (brain/soul.md, voice.md) are the copy's own. Upstream's fingerprint of each is kept in .engine-version
// `seed`. When one changes, the copy gets one inbox item (inbox/engine-seed-changed-<rev>.md) with the diff against the last
// text it saw. A bundle carries no seed text, so that item says "changed" without a diff. A first sync only records.
// --resolve <path> mine|theirs finishes a conflict: mine keeps the file, theirs writes the saved incoming text over it. Either
// way .engine-conflicts/<path> is removed (and the folder when empty), and it commits that alone: "engine conflict <path>: mine|theirs".
// --undo finds the last "engine sync" commit by its hash and reverts that one, never HEAD (a copy commits notes all day, so HEAD is
// often a note). If later work changed the same lines, it stops and changes nothing. The undone version stays away until a newer one.
// What's new (app/whats-new.md, see whats-new.mjs): the dry run shows the notes for every version in between, and a version
// marked (important) or (core) there makes the update go in at the next hourly check.
// Base is found from .engine-version: {source, date, files: {path: sha1 of the last incoming text}}. A copy made before
// `files` existed uses the file at the last commit that touched .engine-version. Files that differ from upstream (merged,
// or kept ours) keep their last incoming text in .engine-base/<path>, so a later merge still has a base.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { listFiles, readFileAt, readSeedAt, isEngine, isSeed, renameFor, renameText } from './engine.mjs';
import { newestTag, yankedTags, compareTags, isHot } from './auto-update.mjs';
import { NOTES_FILE, notesBetween, priorityBetween, newestNoted, notesText, syncsIn, versionAt } from './whats-new.mjs';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const noCheck = args.includes('--no-check'); // skip the build check after --apply
const asJson = args.includes('--json'); // dry run as one JSON line for the app's Engine card
const resolveAt = args.indexOf('--resolve');
const undo = args.includes('--undo');
const srcArg = resolveAt < 0 && !undo ? args.find((a) => !a.startsWith('--')) : null;
if (!srcArg && resolveAt < 0 && !undo) {
  console.error('Usage: node app/sync-engine.mjs <git-url-or-Koji-folder-or-bundle> [--apply]   (run inside the copy)');
  process.exit(1);
}
const COPY = process.cwd();
const abs = (f) => path.join(COPY, f);
const git = (a, o = {}) => execFileSync('git', a, { cwd: COPY, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...o });
const fail = (m) => { console.error(m); process.exit(1); };

// ---- A git URL as the source: shallow-clone it outside the repo; the clone is deleted when this script exits ----
const isUrl = (s) => /^(https?|ssh|git|file):\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s);
const hideLogin = (u) => u.replace(/^([a-z+]+:\/\/)[^/@]*@/i, '$1'); // never print or record user:token@
let srcUrl = null;
let version = null; // the release tag taken from a git URL, if it has any
let haveYanked = false; // this copy's own release was pulled upstream (a yanked/ tag): the app files one inbox item about it
let src = srcArg ? path.resolve(srcArg) : null;
if (srcArg && isUrl(srcArg)) {
  srcUrl = hideLogin(srcArg);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-src-'));
  process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const lastLine = (r) => hideLogin(((r.stderr || r.error?.message || '').trim().split('\n').pop()) ?? '');
  // Git matches `v*` against the tail of a ref, so it also lists a yank marker, yanked/vX.Y.Z (newestTag skips those).
  const ls = spawnSync('git', ['ls-remote', '--tags', '--refs', '--', srcArg, 'v*'], { encoding: 'utf8', env });
  if (ls.status !== 0) fail(`Could not reach ${srcUrl}: ${lastLine(ls)}`);
  version = newestTag(ls.stdout);
  // Never downgrade: the newest tag that is not yanked is older than what this copy has (it took one that was pulled),
  // or every release was pulled. The merge base is this copy's own .engine-base, so stepping back through it would be unsafe.
  const have = (() => { try { return JSON.parse(fs.readFileSync(path.join(COPY, '.engine-version'), 'utf8')).version; } catch { return null; } })();
  haveYanked = !!have && yankedTags(ls.stdout).has(have);
  const hasReleases = /refs\/tags\/v\d+\.\d+\.\d+$/m.test(ls.stdout);
  if (resolveAt < 0 && ((version && have && /^v\d+\.\d+\.\d+$/.test(have) && compareTags(version, have) < 0) || (!version && hasReleases))) {
    const nm = fs.existsSync(path.join(COPY, 'AGENTS.md')) ? fs.readFileSync(path.join(COPY, 'AGENTS.md'), 'utf8').match(/> Your name is \*\*([^*]+)\*\*/)?.[1] ?? 'Koji' : 'Koji';
    if (asJson) console.log(JSON.stringify({ name: nm, rev: '', ...(version && { version }), priority: 'normal', behind: false, ...(haveYanked && { haveYanked }), counts: {}, files: [] }));
    else console.log(`${nm} is up to date: ${version ? `the newest release that is not pulled is ${version}, older than the ${have} this copy has` : 'every release was pulled'}. Nothing was changed.`);
    process.exit(0);
  }
  const c = spawnSync('git', ['-c', 'advice.detachedHead=false', 'clone', '--depth', '1', '--quiet', ...(version ? ['--branch', version] : []), '--', srcArg, tmp], { encoding: 'utf8', env });
  if (c.status !== 0) fail(`Could not clone ${srcUrl}: ${hideLogin(((c.stderr || c.error?.message || '').trim().split('\n').pop()) ?? '')}`);
  src = tmp;
}
const norm = (b) => b.toString('utf8').replace(/\r\n/g, '\n');
const sha = (s) => crypto.createHash('sha1').update(s).digest('hex');

// ---- The copy ----
const verPath = path.join(COPY, '.engine-version');
if (!fs.existsSync(verPath)) fail('No .engine-version here. Run this inside a copy made by new-instance.mjs.');
const ver = JSON.parse(fs.readFileSync(verPath, 'utf8'));
try { git(['rev-parse', '--git-dir']); } catch { fail('The copy is not a git repo, so a sync could not be undone.'); }
// Only engine files matter: the commit lists its paths, so a dirty inbox or memory note won't ride along.
const dirtyEngine = () => git(['status', '--porcelain', '--', 'app', '.claude', '.gitignore', '.gitattributes', 'AGENTS.md', 'CLAUDE.md', 'APP.md', 'README.md', 'setup.sh', 'setup.ps1', 'brain/router.md', '.engine-version', '.engine-base', '.engine-conflicts']).trim();
// ---- --undo: take back the last update ----
if (undo) {
  const last = syncsIn(COPY)[0];
  if (!last) fail('No update to undo: this copy has not had one.');
  if (last.undone) fail('The last update is already undone.');
  const dirty = dirtyEngine();
  if (dirty) fail('Uncommitted changes in engine files here. Commit or stash them first, then undo again:\n' + dirty);
  const was = versionAt(COPY, last.hash) ?? last.rev, back = versionAt(COPY, `${last.hash}^`);
  const r = spawnSync('git', ['revert', '--no-edit', last.hash], { cwd: COPY, encoding: 'utf8' });
  if (r.status !== 0) {
    const stuck = git(['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean);
    // An inbox item the sync filed has moved on since (answered, done): it stays as it is now. Anything else is the user's work.
    const mine = stuck.filter((f) => !f.startsWith('inbox/'));
    const settled = stuck.length > 0 && !mine.length
      && spawnSync('git', ['add', '--', ...stuck], { cwd: COPY }).status === 0
      && spawnSync('git', ['-c', 'core.editor=true', 'revert', '--continue'], { cwd: COPY }).status === 0;
    if (!settled) {
      if (stuck.length) spawnSync('git', ['revert', '--abort'], { cwd: COPY });
      fail(mine.length ? `Not undone: these files were changed again after the update, so undoing it would lose that work:\n${mine.join('\n')}\nNothing was changed.`
        : `Not undone, and nothing was changed: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
    }
  }
  // The version it goes back to may be too old to know about "undone". Every updater skips a rev that failed recently, so say that, far ahead.
  const autoFile = abs('state/engine-auto.json');
  let auto = {};
  try { auto = JSON.parse(fs.readFileSync(autoFile, 'utf8')); } catch { /* none yet */ }
  fs.mkdirSync(path.dirname(autoFile), { recursive: true });
  fs.writeFileSync(autoFile, JSON.stringify({ ...auto, failedRev: last.rev, failedAt: '2099-01-01T00:00:00.000Z' }, null, 2));
  console.log(`Undid ${was}${back && back !== was ? `, back on ${back}` : ''}. It stays away until a newer version comes out. Rebuild the app with: node app/up.mjs`);
  process.exit(0);
}
// ---- --resolve <path> mine|theirs: finish one conflict ----
// A conflict left ours in place, the incoming text in .engine-conflicts/<path>, and that same text as the merge base in
// .engine-base/<path> with its hash in .engine-version. So "mine" only drops the saved text (the file then reads as a kept
// local edit), and "theirs" writes it over ours and drops the base too (the file then reads as in sync).
if (resolveAt >= 0) {
  const [rel, choice] = [args[resolveAt + 1] ?? '', args[resolveAt + 2]].map((a) => a?.replace(/\\/g, '/'));
  if (!rel || !['mine', 'theirs'].includes(choice)) fail('Usage: node app/sync-engine.mjs --resolve <path> mine|theirs   (run inside the copy)');
  const saved = `.engine-conflicts/${rel}`;
  if (rel.split('/').includes('..') || path.isAbsolute(rel) || !fs.existsSync(abs(saved))) {
    const open = fs.existsSync(abs('.engine-conflicts')) ? fs.readdirSync(abs('.engine-conflicts'), { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => path.relative(abs('.engine-conflicts'), path.join(d.parentPath, d.name)).replace(/\\/g, '/')) : [];
    fail(`No saved conflict for ${rel}.` + (open.length ? ` Open conflicts: ${open.join(', ')}` : ' There are no open conflicts.'));
  }
  const touched = [saved];
  if (choice === 'theirs') {
    fs.writeFileSync(abs(rel), fs.readFileSync(abs(saved)));
    touched.push(rel);
    if (fs.existsSync(abs(`.engine-base/${rel}`))) { fs.rmSync(abs(`.engine-base/${rel}`)); touched.push(`.engine-base/${rel}`); }
  }
  fs.rmSync(abs(saved));
  for (let d = path.dirname(abs(saved)); d.startsWith(abs('.engine-conflicts')) && fs.readdirSync(d).length === 0; d = path.dirname(d)) fs.rmdirSync(d);
  git(['add', '-A', '--', ...touched]);
  git(['commit', '-m', `engine conflict ${rel}: ${choice}`, '--', ...touched]);
  const left = fs.existsSync(abs('.engine-conflicts'));
  console.log(`Resolved ${rel}: ${choice === 'mine' ? 'kept yours' : 'took the incoming text'}. Undo with: git revert ${git(['rev-parse', '--short', 'HEAD']).trim()}` + (left ? '' : '\nNo conflicts left: mark the engine-conflict inbox item done.'));
  process.exit(0);
}

const agents = fs.existsSync(path.join(COPY, 'AGENTS.md')) ? fs.readFileSync(path.join(COPY, 'AGENTS.md'), 'utf8') : '';
const name = agents.match(/> Your name is \*\*([^*]+)\*\*/)?.[1] ?? 'Koji';

// ---- The incoming engine ----
let rev, files, readIncoming, built, priority = 'normal'; // built comes from a bundle only; priority from a bundle or the notes
const seedIn = {}; // seed path -> {hash, text?}: upstream's fingerprint now; text only from a Koji folder
if (fs.existsSync(path.join(src, 'manifest.json'))) {
  const m = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
  rev = m.source;
  built = m.built;
  priority = ['core', 'important'].includes(m.priority) ? m.priority : 'normal';
  files = m.files;
  for (const [f, hash] of Object.entries(m.seed ?? {})) if (isSeed(f)) seedIn[f] = { hash };
  readIncoming = (f) => fs.readFileSync(path.join(src, f));
} else if (fs.existsSync(path.join(src, '.git'))) {
  if (path.resolve(src) === path.resolve(COPY)) fail('Source and copy are the same folder.');
  rev = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: src, encoding: 'utf8' }).trim();
  const listed = listFiles(src);
  files = listed.engine;
  for (const f of listed.seed) {
    const text = norm(readSeedAt(src, 'HEAD', f));
    seedIn[f] = { hash: sha(text), text };
  }
  readIncoming = (f) => readFileAt(src, 'HEAD', f);
} else fail(`${srcUrl ?? src} has no manifest.json and is not a Koji folder.`);
const rev7 = String(rev).slice(0, 7);

// ---- What's new: the notes between the version this copy is on and the incoming one ----
const readText = (read) => { try { return norm(read()); } catch { return ''; } };
const notesIn = files.includes(NOTES_FILE) ? renameText(readText(() => readIncoming(NOTES_FILE)), 'Koji', name) : '';
const onVersion = ver.version ?? newestNoted(readText(() => fs.readFileSync(abs(NOTES_FILE))));
const notes = notesBetween(notesIn, onVersion, version);
if (!isHot(priority)) priority = priorityBetween(notesIn, onVersion, version);
const undone = !!syncsIn(COPY).find((s) => s.rev === rev7)?.undone; // it was here before and got taken back

// ---- Helpers ----
const readOurs = (f) => (fs.existsSync(abs(f)) ? renameFor(f, norm(fs.readFileSync(abs(f))), name) : null);
const baseRev = git(['log', '-1', '--format=%H', '--', '.engine-version']).trim();
const readBaseRev = (f) => {
  if (!baseRev) return null;
  try { return renameFor(f, norm(git(['show', `${baseRev}:${f}`], { encoding: 'buffer' })), name); } catch { return null; }
};
const readStoredBase = (f) => (fs.existsSync(abs(`.engine-base/${f}`)) ? norm(fs.readFileSync(abs(`.engine-base/${f}`))) : null);

/** A file that was seed and is now engine (brain/router.md, never renamed): its base is the last upstream seed text seen. */
function seedBase(f) {
  const hash = ver.seed?.[f];
  const texts = [readStoredBase(f), readBaseRev(f)].filter((t) => t != null);
  if (!hash) return texts.length ? { hash: sha(texts.at(-1)), text: texts.at(-1) } : null; // never synced: the text it was made with
  return { hash, text: texts.find((t) => sha(t) === hash) };
}

/** {hash, text?} for what the copy last got from upstream, or null if this file is new. */
function baseOf(f, ours) {
  if (!ver.files) {
    const t = readBaseRev(f);
    return t == null ? null : { hash: sha(t), text: t };
  }
  const hash = ver.files[f];
  if (!hash) return seedBase(f);
  const stored = readStoredBase(f);
  const text = ours != null && sha(ours) === hash ? ours : stored != null && sha(stored) === hash ? stored : undefined;
  return { hash, text };
}

function merge(f, ours, base, theirs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-engine-'));
  try {
    const [o, b, t] = ['ours', 'base', 'theirs'].map((n) => path.join(dir, n));
    fs.writeFileSync(o, ours); fs.writeFileSync(b, base); fs.writeFileSync(t, theirs);
    const r = spawnSync('git', ['merge-file', '-p', '-L', 'ours', '-L', 'base', '-L', 'incoming', o, b, t], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout : null;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Unified diff of two texts, without file headers. Uses git's own diff, which the sync already needs. */
function unifiedDiff(a, b) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-seed-'));
  try {
    const [pa, pb] = [path.join(dir, 'was'), path.join(dir, 'now')];
    fs.writeFileSync(pa, a); fs.writeFileSync(pb, b);
    const out = spawnSync('git', ['diff', '--no-index', '--no-color', '--', pa, pb], { encoding: 'utf8' }).stdout;
    return out.slice(out.indexOf('\n@@') + 1).trimEnd();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ---- Plan ----
const plan = []; // {f, action: add|update|merge|keep|conflict|notice|delete|same|skip, text?, theirs?}
const newHashes = {};
const incoming = new Set(files);
for (const f of files) {
  if (!isEngine(f)) continue; // a bundle must not reach into seed or the copy's own files
  const theirs = renameFor(f, norm(readIncoming(f)), name);
  newHashes[f] = sha(theirs);
  const ours = readOurs(f);
  const base = baseOf(f, ours);
  if (ours === null) plan.push(base ? { f, action: 'skip', note: 'deleted here, left deleted' } : { f, action: 'add', text: theirs, theirs });
  // AGENTS.md's name note is generated (app/engine.mjs ENGINE_NOTE), and readOurs regenerates it too, so a new note
  // wording compares as "same". Write it when the file on disk still has the old wording.
  else if (ours === theirs && f === 'AGENTS.md' && norm(fs.readFileSync(abs(f))) !== theirs) plan.push({ f, action: 'update', text: theirs, theirs, note: 'name note refreshed' });
  else if (ours === theirs) plan.push({ f, action: 'same', theirs });
  else if (base && sha(ours) === base.hash) plan.push({ f, action: 'update', text: theirs, theirs });
  else if (base && sha(theirs) === base.hash) plan.push({ f, action: 'keep', theirs, note: 'local edit, upstream unchanged' });
  else {
    const merged = base?.text != null ? merge(f, ours, base.text, theirs) : null;
    plan.push(merged != null ? { f, action: 'merge', text: merged, theirs } : { f, action: 'conflict', theirs });
  }
}
// Removed upstream: engine files tracked here that the source no longer lists.
for (const f of git(['ls-files']).split('\n').filter(Boolean)) {
  if (!isEngine(f) || incoming.has(f)) continue;
  // Only a file the last release gave this copy. One it kept because it was edited here, or brought back since, is the
  // copy's own: without this the next update took it for unchanged (its own last commit was the only base) and deleted it.
  if (ver.files && !ver.files[f]) continue;
  const ours = readOurs(f);
  const base = ours == null ? null : baseOf(f, ours);
  if (base && sha(ours) === base.hash) plan.push({ f, action: 'delete' });
  else if (base) plan.push({ f, action: 'skip', note: 'removed upstream but edited here, kept' });
}

// ---- Seed files: a changed fingerprint is a notice, never a write ----
// A first sync (no seed record yet) only records. Later, a changed fingerprint files one item on apply.
const seedChanged = Object.keys(seedIn).filter((f) => ver.seed?.[f] && ver.seed[f] !== seedIn[f].hash);
for (const f of seedChanged) plan.push({ f, action: 'notice', note: 'upstream changed: take or skip' });
const seedNext = { ...Object.fromEntries(Object.entries(ver.seed ?? {}).filter(([f]) => isSeed(f))), ...Object.fromEntries(Object.entries(seedIn).map(([f, s]) => [f, s.hash])) };

// ---- Report ----
const count = (a) => plan.filter((p) => p.action === a).length;
const order = ['add', 'update', 'merge', 'delete', 'conflict', 'notice', 'keep', 'skip'];
const changes = plan.filter((p) => p.action !== 'same').sort((a, b) => order.indexOf(a.action) - order.indexOf(b.action));
if (asJson) {
  // "behind" = something would be written; keep and skip never change a file, so they don't count. A notice writes an item.
  const behind = plan.some((p) => ['add', 'update', 'merge', 'delete', 'conflict', 'notice'].includes(p.action));
  const counts = Object.fromEntries([...order, 'same'].map((a) => [a, count(a)]));
  console.log(JSON.stringify({ name, rev: rev7, ...(version && { version }), ...(haveYanked && { haveYanked }), priority, behind, ...(undone && { undone }), ...(notes.length && { notes }), counts, files: changes.map(({ f, action, note }) => ({ f, action, note })) }));
  process.exit(0);
}
for (const p of changes) console.log(`${p.action.padEnd(8)} ${p.f}${p.note ? `  (${p.note})` : ''}`);
console.log(`\n${name} <- engine ${version ? `${version} (${rev7})` : rev7}: ${count('add')} added, ${count('update')} updated, ${count('merge')} merged, ${count('delete')} deleted, ` +
  `${count('conflict')} conflicts, ${count('notice')} seed notices, ${count('keep')} local edits kept, ${count('skip')} skipped, ${count('same')} already current.`);
if (!apply && notes.length) console.log(`\nWhat's new:\n${notesText(notes)}\n`);
if (!apply && undone) console.log('You undid this version before. The automatic update skips it; --apply brings it back.');
if (!apply) { console.log('Dry run. Add --apply to write it as one commit.'); process.exit(0); }
const dirty = dirtyEngine();
if (dirty) fail('Uncommitted changes in engine files here. Commit or stash them first so the sync commit stays clean:\n' + dirty);

// ---- Apply ----
const touched = new Set(['.engine-version']);
const write = (f, text) => { fs.mkdirSync(path.dirname(abs(f)), { recursive: true }); fs.writeFileSync(abs(f), text); touched.add(f); };
for (const p of plan) {
  if (p.action === 'notice') continue; // seed files are the copy's own: the item below carries the change
  if (p.text != null) write(p.f, p.text);
  if (p.action === 'delete') { fs.rmSync(abs(p.f)); touched.add(p.f); }
  if (p.action === 'conflict') write(`.engine-conflicts/${p.f}`, p.theirs);
  // Anything that now differs from upstream remembers the incoming text as its next merge base.
  const diverged = ['merge', 'keep', 'conflict'].includes(p.action);
  if (diverged) write(`.engine-base/${p.f}`, p.theirs);
  else if (fs.existsSync(abs(`.engine-base/${p.f}`))) { fs.rmSync(abs(`.engine-base/${p.f}`)); touched.add(`.engine-base/${p.f}`); }
}
const conflicts = plan.filter((p) => p.action === 'conflict').map((p) => p.f);
if (conflicts.length) {
  const item = `inbox/engine-conflict-${rev7}.md`;
  write(item, `---
title: "Engine sync ${rev7}: ${conflicts.length} file${conflicts.length > 1 ? 's need' : ' needs'} a merge"
for: koji
status: open
created: ${new Date().toISOString().slice(0, 10)}
---

An engine sync found files changed both here and upstream that could not merge cleanly. Your version is untouched.
The incoming version is saved next to it under \`.engine-conflicts/\`. For each file, fold what you want from the
incoming version into yours, then drop the \`.engine-conflicts/\` copy and mark this done. Or settle each file with one command
(run in this folder): \`node app/sync-engine.mjs --resolve <path> mine\` keeps yours, \`... theirs\` takes the incoming text.

${conflicts.map((f) => `- \`${f}\` (incoming: \`.engine-conflicts/${f}\`): \`node app/sync-engine.mjs --resolve ${f} mine|theirs\``).join('\n')}

## Updates
- ${new Date().toISOString().slice(0, 10)} (koji): created by sync-engine.
`);
}
// One item for all changed seed files. The diff is against the text saved from the last sync; a bundle has none.
const seedNotices = plan.filter((p) => p.action === 'notice').map((p) => p.f);
if (seedNotices.length) {
  const today = new Date().toISOString().slice(0, 10);
  const sections = seedNotices.map((f) => {
    const now = seedIn[f].text;
    if (now == null) return `### \`${f}\`\n\nChanged upstream. This source is a bundle, which carries no seed text, so there is no diff. Sync from a Koji folder to get one.`;
    const was = readStoredBase(f);
    if (was == null) return `### \`${f}\`\n\nChanged upstream. No earlier text was saved, so there is no diff yet. The new upstream text is saved at \`.engine-base/${f}\`.`;
    return `### \`${f}\`\n\n\`\`\`diff\n${unifiedDiff(was, now)}\n\`\`\``;
  });
  write(`inbox/engine-seed-changed-${rev7}.md`, `---
title: "Upstream changed ${seedNotices.join(', ')}: take or skip"
for: koji
status: open
created: ${today}
---

Upstream changed these files. They are yours, so the sync didn't touch them. To take a change, edit your copy by hand.
To skip it, leave the file alone. Either way, mark this done.

${sections.join('\n\n')}

## Updates
- ${today} (koji): created by sync-engine from engine ${rev7}.
`);
}
// Keep the last text upstream had for each seed file, so the next diff is against it. A bundle carries no text, so a
// notice from one drops the old text rather than diff against something stale.
for (const f of Object.keys(seedIn)) {
  if (seedIn[f].text != null) { if (readStoredBase(f) !== seedIn[f].text) write(`.engine-base/${f}`, seedIn[f].text); }
  else if (seedNotices.includes(f) && fs.existsSync(abs(`.engine-base/${f}`))) { fs.rmSync(abs(`.engine-base/${f}`)); touched.add(`.engine-base/${f}`); }
}
write('.engine-version', JSON.stringify({ source: rev, ...(srcUrl ? { url: srcUrl } : ver.url && { url: ver.url }), ...(ver.from && { from: ver.from }), ...(version && { version }), date: new Date().toISOString().slice(0, 10), ...((built ?? ver.built) && { built: built ?? ver.built }), files: newHashes, ...(Object.keys(seedNext).length && { seed: seedNext }) }, null, 2) + '\n');
const list = [...touched];
git(['add', '-A', '--', ...list]);
git(['commit', '-m', `engine sync ${rev7}`, '--', ...list]);
console.log(`Committed "engine sync ${rev7}". Undo with: node app/sync-engine.mjs --undo`);

// ---- Safety net: a sync that breaks the build is reverted at once ----
const astroBin = path.join(COPY, 'app', 'node_modules', 'astro', 'bin', 'astro.mjs');
if (noCheck) console.log('Build check skipped (--no-check).');
else if (!list.some((f) => f.startsWith('app/'))) console.log('No app/ files changed, so no build check.');
else if (list.some((f) => /^app\/package(-lock)?\.json$/.test(f))) console.log('app/package.json changed: run npm install in app/, then node app/up.mjs to check the build.');
else if (!fs.existsSync(astroBin)) console.log('No app/node_modules here, so no build check. Run npm install in app/ first.');
else {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-check-'));
  const b = spawnSync(process.execPath, [astroBin, 'build', '--outDir', out], { cwd: path.join(COPY, 'app'), encoding: 'utf8' });
  fs.rmSync(out, { recursive: true, force: true });
  if (b.status === 0) console.log('Build check passed.');
  else {
    const tail = ((b.stdout ?? '') + (b.stderr ?? '')).trim().split('\n').slice(-15).join('\n');
    git(['revert', '--no-edit', 'HEAD']);
    const today = new Date().toISOString().slice(0, 10);
    const item = `inbox/engine-sync-reverted-${rev7}.md`;
    fs.writeFileSync(abs(item), `---
title: "Engine sync ${rev7} broke the build and was reverted"
for: user
status: open
created: ${today}
---

The new engine did not build, so sync-engine took the update back. This copy is back on its old engine and still works.
Last lines of the build output:

\`\`\`
${tail}
\`\`\`

Tell upstream which file broke. The automatic update now waits for a newer version. To try this one again: Status → Setup → Engine → **Apply update**.

## Updates
- ${today} (koji): created by sync-engine.
`);
    git(['add', '--', item]);
    git(['commit', '-m', `engine sync ${rev7}: reverted, build failed`, '--', item]);
    console.error(`Build check failed, so the sync was reverted. See ${item}.\n${tail}`);
    process.exit(1);
  }
}
