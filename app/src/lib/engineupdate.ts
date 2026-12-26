import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { KOJI_HOME, STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import { notify } from './push';
import { createItem, getItem, addLine } from './inbox';
import { commitPaths } from './git';
import { decide, dueForCheck, isHot, failureKind, checkFailsTooLong, CORE_URL, isGitUrl } from '../../auto-update.mjs';
import { syncsIn, versionAt } from '../../whats-new.mjs';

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
// Every hour the app dry-runs the sync. An update marked core or important (app/whats-new.md, or a bundle's own mark) is applied at once; a normal one at most once a
// day (app/auto-update.mjs decides). Applying is the same one commit as the button, with the same build check, and Undo update takes it back.
// An undone version waits for a newer one. A failure files one task for the user (noteFailure). Conflicts keep the copy's version and file an inbox item. On by default; the Engine card has the off switch.
export interface AutoStatus { enabled: boolean; lastCheck?: string; lastTried?: string; failedRev?: string; failedAt?: string; lastResult?: string; notedYank?: string; checkFails?: { since: string; count: number }; failItem?: { slug: string; key: string } }
export const getAuto = (): AutoStatus => ({ enabled: true, ...readJson<Partial<AutoStatus>>(AUTO, {}) });
const saveAuto = (patch: Partial<AutoStatus>) => writeJson(AUTO, { ...getAuto(), ...patch });
export const setAutoEnabled = (enabled: boolean) => saveAuto({ enabled });

let running = false;

/** The last update that is still in, as the button and its question name it. Null: nothing to undo. */
export function canUndo(): { version: string; back: string | null } | null {
  const last = syncsIn(KOJI_HOME)[0];
  return last && !last.undone ? { version: versionAt(KOJI_HOME, last.hash) ?? last.rev, back: versionAt(KOJI_HOME, `${last.hash}^`) } : null;
}

/** An automatic update couldn't go in: one task for the user per version (`key`), with the reason in plain words. A later reason goes on the same open task. */
function noteFailure(key: string, title: string, lines: string[]) {
  const had = getAuto().failItem;
  if (had?.key === key) return;
  const open = had && getItem(had.slug);
  let slug: string, file: string;
  if (open && open.status !== 'done') {
    slug = had!.slug;
    file = addLine(open, 'koji', `${title}. ${lines.join(' ').replace(/\s+/g, ' ')}`);
  } else {
    const made = createItem(title, 'user', lines.join('\n\n'), { from: 'app', extra: { about: 'engine-update' }, by: 'koji', note: "filed by the app's engine update check." });
    slug = made.item.slug; file = made.path;
  }
  commitPaths([file], 'inbox: an engine update could not go in, via app');
  saveAuto({ failItem: { slug, key } });
}

/** An update went in, or there's nothing left to bring in: the task about a failed one is settled. */
export function closeFailure(why: string) {
  const had = getAuto().failItem;
  if (!had) return;
  const item = getItem(had.slug);
  if (item && item.status !== 'done') {
    item.status = 'done';
    commitPaths([addLine(item, 'koji', why)], 'inbox: engine update task settled, via app');
  }
  saveAuto({ failItem: undefined });
}

/** The hourly check itself didn't get through. Usually just offline, so it only becomes a task after days of it. */
function checkFailed(now: string, why: string) {
  const had = getAuto().checkFails;
  const f = { since: had?.since ?? now, count: (had?.count ?? 0) + 1 };
  saveAuto({ checkFails: f, lastResult: `${now}: ${why}` });
  if (checkFailsTooLong(f)) noteFailure('check', "Koji can't check for updates", [
    `The hourly check for updates has failed since ${f.since.slice(0, 10)}. Koji still works; it just stays on the version it has.`,
    `The reason: ${why}`,
    'Check that this computer is online and that the address under Status → Setup → Engine is right. This closes by itself once a check gets through and nothing is left to update.',
  ]);
}

/** This copy's own release was pulled upstream (a yanked/vX.Y.Z tag). File one inbox item per pulled tag, never a push and never a rollback:
 *  the copy may have local work on top, so a revert is the user's call. Remembered in notedYank so it isn't repeated hourly. */
function noteYank(haveYanked: boolean | undefined, st: AutoStatus) {
  const have = readJson<{ version?: string }>(VERSION, {}).version;
  if (!haveYanked || !have || st.notedYank === have) return;
  const sync = canUndo();
  const body = [
    `The base repo pulled release ${have}, which this copy has. Copies skip a pulled release, and this one won't step back to an older one by itself.`,
    '',
    'Pick one, and say which:',
    `1. **Wait** for the next release. Nothing to do; it comes in as usual.`,
    sync ? '2. **Undo it now:** Status → Setup → Engine → **Undo update** (or `node app/sync-engine.mjs --undo`). Your own notes and edits stay.' : '2. **Undo it now:** not possible here, because this copy started on that release.',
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
    if (!reachable(source)) return checkFailed(now, `the update source isn't reachable: ${source}`);
    const dry = await run([source, '--json']);
    let j: { behind: boolean; rev: string; version?: string; priority?: string; undone?: boolean; haveYanked?: boolean };
    try { j = JSON.parse(dry.out.split('\n').pop()!); } catch { return checkFailed(now, dry.out.split('\n')[0].slice(0, 200)); }
    saveAuto({ checkFails: undefined });
    if (!j.behind || j.undone) closeFailure(j.behind ? 'settled: that version was undone, so there is nothing to bring in.' : 'settled: this copy is up to date.');
    noteYank(j.haveYanked, st);
    const d = decide(j, st);
    if (!d.apply) return saveAuto({ lastResult: `${now}: ${d.why}` });
    const hot = isHot(j.priority);
    saveAuto({ lastTried: now });
    const r = await run([source, '--apply']);
    if (!r.ok) {
      const v = j.version ?? j.rev, kind = failureKind(r.out);
      if (kind === 'reach') return checkFailed(now, r.out.split('\n')[0].slice(0, 200)); // offline halfway: not this version's fault, so it isn't held back
      saveAuto({ failedRev: j.rev, failedAt: now, lastResult: `${now}: ${v} did not apply: ${r.out.split('\n')[0].slice(0, 200)}` });
      if (kind !== 'build') noteFailure(j.rev, `Koji update ${v} didn't go in`, kind === 'edits' ? [
        "Some of Koji's own files have changes that aren't saved in git yet, and the update stops rather than risk them:",
        `\`\`\`\n${r.out.split('\n').slice(1, 21).join('\n')}\n\`\`\``,
        'Reply "save them" and I\'ll commit them, or "drop them" to throw those changes away. The update tries again within a day, or press **Apply update** under Status → Setup → Engine.',
      ] : [
        `Koji still works, on the version it had. The reason:`,
        `\`\`\`\n${r.out.split('\n').slice(0, 20).join('\n').slice(0, 2000)}\n\`\`\``,
        'It tries again within a day. Reply "look into it" and I\'ll find out what is wrong.',
      ]);
      if (hot) await notify(`Koji: ${j.priority} update ${v} didn't go in`, 'There is a task that says why.', '/chat').catch(() => {});
      return;
    }
    saveAuto({ failedRev: undefined, failedAt: undefined, lastResult: `${now}: applied ${j.version ?? j.rev}${hot ? ` (${j.priority})` : ''}` });
    closeFailure(`settled: ${j.version ?? j.rev} went in.`);
    if (hot) await notify(`Koji: ${j.priority} update applied`, `${j.version ?? j.rev} is in. Your chats have a What's new.`, '/chat').catch(() => {});
    askRestart();
  } catch (e) {
    saveAuto({ lastResult: `${new Date().toISOString()}: ${(e as Error).message.slice(0, 200)}` });
  } finally {
    running = false;
  }
}
