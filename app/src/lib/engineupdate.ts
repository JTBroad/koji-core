import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { KOJI_HOME, STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import { notify } from './push';
import { decide, dueForCheck, isHot, CORE_URL, isGitUrl } from '../../auto-update.mjs';

// Engine updates for a copy (one with .engine-version). Shared by the Status page's Engine card (api/engine-update.ts)
// and the automatic check the app's clock runs (autoUpdate). All the real work is app/sync-engine.mjs.

const SETTING = path.join(STATE_DIR, 'engine-source.json');
const AUTO = path.join(STATE_DIR, 'engine-auto.json');
export const VERSION = path.join(KOJI_HOME, '.engine-version');
const LIBRARY = 'library';

// Only a copy that was given the library client (app/library.mjs) can use the `library` source.
const hasLibrary = () => fs.existsSync(path.join(KOJI_HOME, 'app', 'library.mjs'));

/** Where updates come from: what the user pasted, else the folder this copy was made from (stored relative to this copy),
 *  else the git URL it last updated from, else the base repo (CORE_URL). A copy with the library client keeps using that. */
export const sourcePath = () => {
  const pasted = readJson<{ path?: string }>(SETTING, {}).path;
  if (pasted) return pasted;
  const ver = readJson<{ from?: string; url?: string }>(VERSION, {});
  if (ver.from) return path.resolve(KOJI_HOME, ver.from);
  if (ver.url && isGitUrl(ver.url)) return ver.url;
  return hasLibrary() ? LIBRARY : CORE_URL;
};
export const reachable = (source: string) => (source === LIBRARY ? hasLibrary() : isGitUrl(source) || fs.existsSync(source));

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
export interface AutoStatus { enabled: boolean; lastCheck?: string; lastTried?: string; failedRev?: string; failedAt?: string; lastResult?: string }
export const getAuto = (): AutoStatus => ({ enabled: true, ...readJson<Partial<AutoStatus>>(AUTO, {}) });
const saveAuto = (patch: Partial<AutoStatus>) => writeJson(AUTO, { ...getAuto(), ...patch });
export const setAutoEnabled = (enabled: boolean) => saveAuto({ enabled });

let running = false;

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
    let j: { behind: boolean; rev: string; priority?: string };
    try { j = JSON.parse(dry.out.split('\n').pop()!); } catch { return saveAuto({ lastResult: `${now}: check failed: ${dry.out.split('\n')[0].slice(0, 200)}` }); }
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
