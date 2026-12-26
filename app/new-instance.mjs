#!/usr/bin/env node
// Create a new agent from this one: the engine and the soul, none of the personal data.
//   node app/new-instance.mjs <new-folder>
// Copies the engine and seed files as committed at HEAD (see app/engine.mjs): the app, skills, AGENTS / CLAUDE / APP / README.md,
// setup scripts, brain/router.md, and brain/soul.md, voice.md. Uncommitted edits don't travel, so commit first. Starts fresh: brain/user.md, memory/, inbox/, pages/, projects/, GOALS.md.
// Then: `node app/up.mjs` (it installs the packages and links the skills too), and open the app. Onboarding sets the name, tweaks, and password,
// and can queue an import from a v1 folder.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listFiles, readFileAt, readSeedAt } from './engine.mjs';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = process.argv[2] && path.resolve(process.argv[2]);
if (!target) {
  console.error('Usage: node app/new-instance.mjs <new-folder>');
  process.exit(1);
}
if (fs.existsSync(target) && fs.readdirSync(target).length) {
  console.error(`${target} isn't empty. Pick a new folder.`);
  process.exit(1);
}

// Engine and seed files, as committed at HEAD (lists live in app/engine.mjs).
const { engine, seed } = listFiles(SRC);
const files = [...engine.map((f) => [f, readFileAt(SRC, 'HEAD', f)]), ...seed.map((f) => [f, readSeedAt(SRC, 'HEAD', f)])];
for (const [f, bytes] of files) {
  fs.mkdirSync(path.join(target, path.dirname(f)), { recursive: true });
  fs.writeFileSync(path.join(target, f), bytes);
}

// The soul comes over as-is, minus this instance's own tweaks (onboarding asks for new ones).
const soul = path.join(target, 'brain', 'soul.md');
fs.writeFileSync(soul, fs.readFileSync(soul, 'utf8').replace(/\s*## This Instance\r?\n[\s\S]*$/, '\n'));

// Fingerprints of the seed files as upstream had them (before the soul trim above), so the copy's first sync can tell
// whether upstream changed them since. Same hash sync-engine.mjs makes: sha1 of the text with LF line endings.
const seedHashes = Object.fromEntries(files.slice(engine.length).map(([f, bytes]) => [f, crypto.createHash('sha1').update(bytes.toString('utf8').replace(/\r\n/g, '\n')).digest('hex')]));

const today = new Date().toISOString().slice(0, 10);

// Which Koji commit this copy's engine came from. Sync (later) uses it as the base for its three-way check.
// `from` is relative to the copy, so a shared copy carries no drive or user name. On another drive there is no relative path: leave it out (the Engine card asks for the folder).
const rel = path.relative(target, SRC);
const source = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: SRC, encoding: 'utf8' }).trim();
fs.writeFileSync(path.join(target, '.engine-version'), JSON.stringify({ source, ...(!path.isAbsolute(rel) && { from: rel.split(path.sep).join('/') }), date: today, ...(seed.length && { seed: seedHashes }) }, null, 2) + '\n');

const fresh = {
  'brain/user.md': `# The User

Who you work with. Keep this current: fill it in as you learn, and mark guesses **(confirm)**.

---

## Who

## Technical

## Goals

## Preferences

## How They Work With You
`,
  'GOALS.md': `# Goals

What this instance is for, the decisions behind it, and a log. Set the goals with the user early on.

## The Goals
- (to set with the user)

## Decisions

## Open Questions

## Later Ideas

## Log
- **${today}.** Created from Koji's engine with \`app/new-instance.mjs\`.
`,
  'memory/_index.md': `# Memory Index

Table of contents. One line per note. Read this first when recalling; open only
what looks relevant. Rules: \`.claude/skills/memory/SKILL.md\`.
`,
  'memory/daily.md': `# Daily Notes

Scratchpad. Append raw observations at the bottom as \`## YYYY-MM-DD HH:MM\` plus 1–3 sentences.
They get processed into notes (or discarded) by the dream cycle. See the \`memory\` skill.
`,
  'projects/_index.md': `# Projects

Registry of the projects you manage. One row per project, one folder per project here
(\`projects/<name>/project.md\`). The real code stays at \`path\`. See the \`projects\` skill.

| Project | Status | Path | Next task |
| --- | --- | --- | --- |
`,
  'inbox/.gitkeep': '',
  'pages/.gitkeep': '',
};
for (const [f, text] of Object.entries(fresh)) {
  fs.mkdirSync(path.join(target, path.dirname(f)), { recursive: true });
  fs.writeFileSync(path.join(target, f), text);
}

const git = (...args) => execFileSync('git', args, { cwd: target, stdio: 'ignore' });
git('init');
git('add', '-A');
git('commit', '-m', "new instance from Koji's engine (soul and skills, fresh memory)");

console.log(`Created ${target} (${files.length} engine files, fresh memory).

Next:
  cd "${target}"
  node app/up.mjs        (installs the packages, builds, starts)
Then open http://127.0.0.1:4321 to name it, tweak it, set a password, and optionally bring in a v1 folder.
Same machine as another agent? Port 4321 is taken: start with PORT and TS_HTTPS_PORT set (e.g. 4322 and 8443); both are remembered. See README.md.`);
