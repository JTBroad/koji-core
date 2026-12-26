// What a new copy needs before its first start, so there's no setup step to run by hand. up.mjs calls it; safe every time.
// setup.sh / setup.ps1 do the same two jobs for someone who uses a harness without the app.
// Node built-ins only: it runs before the packages are installed. It never stops the app from starting.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const entry = (p) => fs.lstatSync(p, { throwIfNoEntry: false });

/** .agents/skills (pi, Codex, Antigravity) is a link to .claude/skills: a junction on Windows (no admin), a relative symlink elsewhere. */
function linkSkills(home) {
  const target = path.join(home, '.claude', 'skills');
  const link = path.join(home, '.agents', 'skills');
  if (!fs.existsSync(target)) return;
  const there = entry(link);
  // A real folder, or a link that leads somewhere, is someone's choice. A dead link (the folder moved) is remade.
  if (there && (!there.isSymbolicLink() || fs.existsSync(link))) return;
  if (there) fs.unlinkSync(link);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  if (process.platform === 'win32') fs.symlinkSync(target, link, 'junction');
  else fs.symlinkSync('../.claude/skills', link);
  console.log('Linked .agents/skills -> .claude/skills');
}

/** A copy that came as a zip has no git history, and memory and undo live in git: start one. */
function startHistory(home) {
  const dot = path.join(home, '.git'); // a folder, or a file in a git worktree: either way there is history
  // No .gitignore would mean committing passwords and settings (state/, .env), so don't.
  if (entry(dot) || !fs.existsSync(path.join(home, '.gitignore'))) return;
  const env = { ...process.env };
  delete env.GIT_DIR; // set, these would point the commit at another repo
  delete env.GIT_WORK_TREE;
  const git = (...args) => spawnSync('git', args, { cwd: home, env, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let step = git('init', '-q');
  if (step.status === 0) step = git('add', '-A');
  if (step.status === 0) step = git('commit', '-q', '-m', 'first commit: Koji from a shared zip');
  if (step.status === 0) return console.log('Started a git repo with one commit');
  fs.rmSync(dot, { recursive: true, force: true }); // only the one made just now
  console.log(step.error?.code === 'ENOENT'
    ? 'No git history yet: git is not installed. Get it from https://git-scm.com, then run this again.'
    : `No git history yet: git could not commit. Set your name, then run this again:
  git config --global user.name "Your Name"
  git config --global user.email you@example.com
git said: ${(step.stderr ?? '').trim().split('\n').at(-1)}`);
}

export function firstRun(home) {
  // A data or test folder is not a copy of Koji: make nothing there.
  if (!fs.existsSync(path.join(home, 'app', 'up.mjs'))) return;
  for (const job of [linkSkills, startHistory]) {
    try {
      job(home);
    } catch (e) {
      console.log(`Setup step skipped (${e.message}). The app still starts.`);
    }
  }
}
