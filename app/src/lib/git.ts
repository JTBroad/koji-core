import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';

function git(args: string[]): string {
  try {
    return execFileSync('git', args, { cwd: KOJI_HOME, encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return '';
  }
}

/** Time of the newest commit whose message starts with `prefix` (e.g. "dream cycle"). */
export function lastCommitTime(prefix: string): Date | null {
  const out = git(['log', '-1', `--grep=^${prefix}`, '--format=%cI']);
  return out ? new Date(out) : null;
}

/** Date (YYYY-MM-DD) of the last commit that touched `relPath`, or '' if it was never committed. */
export function lastChangeDate(relPath: string): string {
  return git(['log', '-1', '--format=%cs', '--', relPath]);
}

/** Last commit date (YYYY-MM-DD) for each direct child folder under `relDir`, in one git call. */
export function lastChangeDates(relDir: string): Map<string, string> {
  const out = git(['log', '--format=%x1e%cs', '--name-only', '--', relDir]);
  const prefix = relDir.replace(/\\/g, '/').replace(/\/+$/, '') + '/';
  const dates = new Map<string, string>();
  for (const chunk of out.split('\u001e')) {
    if (!chunk.trim()) continue;
    const [date, ...files] = chunk.split(/\r?\n/);
    for (const f of files) {
      if (!f.startsWith(prefix)) continue;
      const child = f.slice(prefix.length).split('/')[0];
      if (child && !dates.has(child)) dates.set(child, date.trim());
    }
  }
  return dates;
}

/** Short hash of the newest commit whose message starts with `prefix`, or ''. */
export function lastCommitHash(prefix: string): string {
  return git(['log', '-1', `--grep=^${prefix}`, '--format=%h']);
}

export function headHash(): string {
  return git(['rev-parse', '--short', 'HEAD']);
}

export function commitSubject(hash: string): string {
  return git(['log', '-1', '--format=%s', hash]);
}

/** Commit just these repo-relative paths. True when nothing is left to commit (a model may have committed them already). Best effort: false if git is busy or fails. */
export function commitPaths(paths: string[], message: string): boolean {
  if (!paths.length) return false;
  // Made and deleted before any commit: git doesn't know it, and one such path would make it refuse all the others
  paths = paths.filter((p) => fs.existsSync(path.join(KOJI_HOME, p)) || git(['ls-files', '--', p]));
  if (!paths.length) return true;
  try {
    execFileSync('git', ['add', '--', ...paths], { cwd: KOJI_HOME, windowsHide: true, stdio: 'ignore' });
    try { execFileSync('git', ['diff', '--cached', '--quiet', '--', ...paths], { cwd: KOJI_HOME, windowsHide: true, stdio: 'ignore' }); return true; } catch { /* there is something to commit */ }
    execFileSync('git', ['commit', '-m', message, '--', ...paths], { cwd: KOJI_HOME, windowsHide: true, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Repo-relative files touched by commits since `since`, limited to `specs` (e.g. ["inbox", "memory"]). */
export function changedSince(since: Date, specs: string[]): string[] {
  const out = git(['log', `--since=${since.toISOString()}`, '--name-only', '--format=', '--', ...specs]);
  return [...new Set(out.split(/\r?\n/).filter(Boolean))];
}

// A folder's current branch, read live (it changes). Cached a few seconds so a polling chat list stays cheap.
const branchCache = new Map<string, { at: number; branch: string | null }>();
export function branchOf(folder: string): string | null {
  const hit = branchCache.get(folder);
  if (hit && Date.now() - hit.at < 5000) return hit.branch;
  let branch: string | null = null;
  try {
    branch = execFileSync('git', ['-C', folder, 'branch', '--show-current'], { encoding: 'utf8', windowsHide: true, timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch { /* not a repo, or git is missing */ }
  branchCache.set(folder, { at: Date.now(), branch });
  return branch;
}

export interface SelfCommit { hash: string; when: string; subject: string; files: string[] }

/** Koji's own commits (message starts with one of `prefixes`) from the last `days` days, newest first. Read-only. Same call as app/changes.mjs. */
export function selfCommits(days = 7, limit = 10, prefixes = ['heartbeat', 'improve', 'dream cycle']): SelfCommit[] {
  const SEP = '\u001e';
  const out = git(['log', `--since=${Math.max(1, Math.floor(days))}.days`, '--name-only', `--format=${SEP}%h|%cI|%s`]);
  return out.split(SEP).filter(Boolean).map((chunk) => {
    const [head, ...files] = chunk.split(/\r?\n/);
    const [hash, when, ...rest] = head.split('|');
    return { hash, when, subject: rest.join('|'), files: files.filter(Boolean) };
  }).filter((r) => prefixes.some((p) => r.subject.startsWith(p))).slice(0, limit);
}
