import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { KOJI_HOME, STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import { notify } from './push';
import { createItem } from './inbox';
import { commitPaths, lastCommitHash } from './git';
import { decide, dueForCheck, isHot, CORE_URL, isGitUrl } from '../../auto-update.mjs';

// Engine updates for a copy (one with .engine-version). Shared by the Status page's Engine card (api/engine-update.ts)
// and the automatic check the app's clock runs (autoUpdate). All the real work is app/sync-engine.mjs.

const SETTING = path.join(STATE_DIR, 'engine-source.json');
const AUTO = path.join(STATE_DIR, 'engine-auto.json');
export const VERSION = path.join(KOJI_HOME, '.engine-version');
/** Where updates come from: what the user pasted, else the folder this copy was made from (stored relative to this copy),
 *  else the git URL it last updated from, else the base repo (CORE_URL). */
export const sourcePath = () => {
  const pasted = readJson<{ path?: string }>(SETTING, {}).path;
  if (pasted) return pasted;
  const ver = readJson<{ from?: string; url?: string }>(VERSION, {});
  if (ver.from) return path.resolve(KOJI_HOME, ver.from);
  if (ver.url && isGitUrl(ver.url)) return ver.url;
  return CORE_URL;
};
export const reachable = (source: string) => isGitUrl(source) || fs.existsSync(source);

// --apply also builds app/ to check the update (and reverts it on failure), so it gets longer than the dry run.
export const run = (args: string[]) =>
  new Promise<{ ok: boolean; out: string }>((resolve) => {
    execFile(process.execPath, [path.join(KOJI_HOME, 'app', 'sync-engine.mjs'), ...args], { cwd: KOJI_HOME, windowsHide: true, timeout: args.includes('--apply') ? 600_000 : 120_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: err ? (stderr || stdout || String(err.message)).trim() : stdout.trim() }));
  });

/** After an apply, app/ may have changed: ask the supervisor to rebuild and restart. True if it was asked. */
export const askRestart = () => {
  const restart = process.ppid === readJson<{ supervisorPid?: number }>(path.join(STATE_DIR, 'app.json'), {}).supervisorPid;
  if (restart) {
    ensureDir(STATE_DIR);
    fs.writeFileSync(path.join(STATE_DIR, 'restart'), 'an engine update was applied');
  }
  return restart;
};

// ---- Automatic updates ----
// Every hour the app dry-runs the sync. An update marked core or important is applied at once; a normal one at most once a
// day (app/auto-update.mjs decides). Applying is the same one revertable commit as the button, with the same build check.
// Conflicts keep the copy's version and file an inbox item. On by default; the Engine card has the off switch.
export interface AutoStatus { enabled: boolean; lastCheck?: string; lastTried?: string; failedRev?: string; failedAt?: string; lastResult?: string; notedYank?: string }
export const getAuto = (): AutoStatus => ({ enabled: true, ...readJson<Partial<AutoStatus>>(AUTO, {}) });
const saveAuto = (patch: Partial<AutoStatus>) => writeJson(AUTO, { ...getAuto(), ...patch });
export const setAutoEnabled = (enabled: boolean) => saveAuto({ enabled });

let running = false;

/** This copy's own release was pulled upstream (a yanked/vX.Y.Z tag). File one inbox item per pulled tag, never a push and never a rollback:
 *  the copy may have local work on top, so a revert is the user's call. Remembered in notedYank so it isn't repeated hourly. */
function noteYank(haveYanked: boolean | undefined, st: AutoStatus) {
  const have = readJson<{ version?: string }>(VERSION, {}).version;
  if (!haveYanked || !have || st.notedYank === have) return;
  const sync = lastCommitHash('engine sync');
  const body = [
    `The base repo pulled release ${have}, which this copy has. Copies skip a pulled release, and this one won't step back to an older one by itself.`,
    '',
    'Pick one, and say which:',
    `1. **Wait** for the next release. Nothing to do; it comes in as usual.`,
    sync ? `2. **Undo it now:** \`git revert ${sync}\` (the last \`engine sync\` commit). Check it isn't mixed with your own work first.` : '2. **Undo it now:** `git revert` the last `engine sync` commit (none was found in the log, so check `git log`).',
    '',
    'Nothing is changed until you choose. I suggest 1, unless something is broken for you right now.',
  ].join('\n');
  const made = createItem(`Engine ${have} was pulled`, 'user', body, { from: 'app', extra: { about: 'engine-yank' }, by: 'koji', note: "filed by the app's engine update check." });
  commitPaths([made.path], `inbox: +1 for user (engine ${have} was pulled) via app`);
  saveAuto({ notedYank: have });
}

/** One automatic pass. Safe to call every tick: it does nothing unless it's time. Never throws. Call only when no chat or job is running (an apply can restart the app). */
export async function autoUpdate(): Promise<void> {
  if (running || !fs.existsSync(VERSION)) return;
  const st = getAuto();
  if (!st.enabled || !dueForCheck(st)) return;
  running = true;
  try {
    const now = new Date().toISOString();
    saveAuto({ lastCheck: now });
    const source = sourcePath();
    if (!reachable(source)) return saveAuto({ lastResult: `${now}: the update source isn't reachable` });
    const dry = await run([source, '--json']);
    let j: { behind: boolean; rev: string; priority?: string; haveYanked?: boolean };
    try { j = JSON.parse(dry.out.split('\n').pop()!); } catch { return saveAuto({ lastResult: `${now}: check failed: ${dry.out.split('\n')[0].slice(0, 200)}` }); }
    noteYank(j.haveYanked, st);
    const d = decide(j, st);
    if (!d.apply) return saveAuto({ lastResult: `${now}: ${d.why}` });
    const hot = isHot(j.priority);
    saveAuto({ lastTried: now });
    const r = await run([source, '--apply']);
    if (!r.ok) {
      saveAuto({ failedRev: j.rev, failedAt: now, lastResult: `${now}: ${j.rev} did not apply: ${r.out.split('\n')[0].slice(0, 200)}` });
      if (hot) await notify(`Koji: ${j.priority} update ${j.rev} did not apply`, 'Check the Engine card or the inbox.', '/').catch(() => {});
      return;
    }
    saveAuto({ failedRev: undefined, failedAt: undefined, lastResult: `${now}: applied ${j.rev}${hot ? ` (${j.priority})` : ''}. Undo with git revert HEAD` });
    if (hot) await notify(`Koji: ${j.priority} update applied`, `Engine ${j.rev} is in. Undo with git revert HEAD.`, '/').catch(() => {});
    askRestart();
  } catch (e) {
    saveAuto({ lastResult: `${new Date().toISOString()}: ${(e as Error).message.slice(0, 200)}` });
  } finally {
    running = false;
  }
}
