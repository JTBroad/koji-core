// What counts as "the engine" (shared by every copy) and what is "seed" (copied once, then the copy's own).
// One place for both lists, used by new-instance.mjs now and by sync-engine later.
//   engine: the app, skills, docs, LICENSE (MIT), setup scripts, brain/router.md (model picks go stale fast), evals/run.sh + prompts.md. Synced to copies.
//   seed:   brain/soul.md, voice.md, reach-out.md. Copied at creation, then they belong to the copy.
//           A copy never gets this instance's own soul or voice: it gets the scrubbed ones in app/seed/ (see SEED_FROM).
// Everything else (memory, inbox, pages, projects, GOALS.md, brain/user.md) is the copy's own and never listed here.
// Files are read from a git ref (HEAD by default), so a version is exactly one commit, not whatever is half-edited.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ENGINE =[/^\.claude\/skills\//, /^app\//, /^(AGENTS|CLAUDE|APP|README)\.md$/, /^\.git(ignore|attributes)$/, /^LICENSE$/, /^setup\.(sh|ps1)$/, /^brain\/router\.md$/, /^evals\/(run\.sh|prompts\.md)$/];
export const SEED = [/^brain\/(soul|voice|reach-out)\.md$/];
// Hold-outs: files under an engine folder that are an instance's own and never ship, in any bundle or sync.
// The list is library/hold-out.txt, a file only the main repo has (library/ is not engine), so the list never ships either.
// One path per line; a line ending in / holds out a whole folder; ! in front ships it
// after all, and the last line that matches wins; # starts a comment. No file means nothing is held out.
const HOLD_FILE = 'library/hold-out.txt';
const parseHold = (text) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
const held = (list, f) => list.reduce((out, line) => {
  const keep = line.startsWith('!'), h = keep ? line.slice(1) : line;
  return (h.endsWith('/') ? f.startsWith(h) : f === h) ? !keep : out;
}, false);
const OWN_HOLD = (() => {
  try { return parseHold(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', HOLD_FILE), 'utf8')); } catch { return []; }
})();

export const isEngine = (f) => ENGINE.some((r) => r.test(f)) && !held(OWN_HOLD, f);
/** Seed files whose text comes from another path in the source repo (scrubbed of personal details). Others are read in place. */
export const SEED_FROM = { 'brain/soul.md': 'app/seed/soul.md', 'brain/voice.md': 'app/seed/voice.md', 'brain/reach-out.md': 'app/seed/reach-out.md' };

export const isSeed = (f) => SEED.some((r) => r.test(f));

const git = (cwd, args, opts = {}) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });

/** Tracked files at `ref` (a commit), split into engine and seed. Paths use forward slashes. */
export function listFiles(repo, ref = 'HEAD') {
  const all = git(repo, ['ls-tree', '-r', '--name-only', ref]).split('\n').filter(Boolean);
  // The source repo's own hold-outs count too: a copy syncing from a folder has no list of its own.
  let theirs = [];
  if (all.includes(HOLD_FILE)) theirs = parseHold(git(repo, ['show', `${ref}:${HOLD_FILE}`]));
  return { engine: all.filter((f) => isEngine(f) && !held(theirs, f)), seed: all.filter(isSeed) };
}

/** One file's bytes as committed at `ref`. */
export const readFileAt = (repo, ref, file) => git(repo, ['show', `${ref}:${file}`], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });

/** A seed file's bytes as a copy should get them (the scrubbed version where SEED_FROM names one). */
export const readSeedAt = (repo, ref, file) => readFileAt(repo, ref, SEED_FROM[file] ?? file);

// ---- Renaming ----
// The engine says "Koji". A copy says its own name. Sync applies the same rename to the old and new engine text
// before comparing, so a renamed file doesn't look locally edited.

// One line: renameAgentsMd finds and replaces an earlier note by its first line.
export const ENGINE_NOTE = (name) =>
  `> Your name is **${name}**. You are a Koji agent: you run on Koji, an agent system. Memory notes, pages and other ` +
  `files that say "Koji" mean that system, or an agent built on it like you, so read them as being about you and how ` +
  `you work, not about someone else. File formats still say \`koji\` in lowercase ` +
  `(\`for: koji\` in inbox items, \`(koji)\` on update lines): in this folder, that means you.`;

/** Whole word, same case: "Koji" becomes the new name, but not KOJI_HOME, `koji` in file formats, or a longer word like KojiBot. Works on LF text. */
export const renameText = (s, from, to) => s.replace(new RegExp(`\\b${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), to);

/** AGENTS.md also carries the name note: drop an earlier one, rename, then put the new note right under the "# You are …" heading. */
export const renameAgentsMd = (s, from, to) =>
  renameText(s.replace(/\n> Your name is \*\*[^\n]*\n/, ''), from, to).replace(/\n\n/, `\n\n${ENGINE_NOTE(to)}\n\n`);

/** Files a copy renames: the identity docs and skills, exactly what onboarding renames (app/src/lib/identity.ts). App code keeps saying "Koji". */
export const isRenamed = (f) => /^(AGENTS|APP|README)\.md$/.test(f) || /^\.claude\/skills\/.*\.(md|html)$/.test(f);

/** Rename an engine file's text for a copy called `name`. The engine's own name is "Koji". Files outside isRenamed pass through. */
export const renameFor = (file, s, name) =>
  name === 'Koji' || !isRenamed(file) ? s : file === 'AGENTS.md' ? renameAgentsMd(s, 'Koji', name) : renameText(s, 'Koji', name);
