// What an update brought. Shared by sync-engine.mjs (dry run, --undo), the app (src/lib/whats-new.ts) and the release script.
// Two sources, both plain: the notes in app/whats-new.md, and this repo's own "engine sync <rev>" commits.
import { execFileSync } from 'node:child_process';
import { compareTags } from './auto-update.mjs';

export const NOTES_FILE = 'app/whats-new.md';
const RANK = { normal: 0, important: 1, core: 2 };

/** whats-new.md as [{version, priority, text}], in the file's order (newest first). Text above the first version is for its editors. */
export function parseNotes(md) {
  const out = [];
  for (const line of String(md ?? '').replace(/\r\n/g, '\n').split('\n')) {
    const h = line.match(/^## (v\d+\.\d+\.\d+)(?:\s+\((important|core)\))?\s*$/);
    if (h) out.push({ version: h[1], priority: h[2] ?? 'normal', text: '' });
    else if (out.length) out.at(-1).text += `${line}\n`;
  }
  return out.map((e) => ({ ...e, text: e.text.trim() }));
}

/** The newest version the notes know, or null. A copy that follows a folder has no release number, so this stands in for one. */
export const newestNoted = (md) => parseNotes(md).map((e) => e.version).sort(compareTags).at(-1) ?? null;

/** Notes for every version after `from`, up to `to` (null = the newest), newest first. `from` unknown: only the version arrived at. */
export function notesBetween(md, from, to = null) {
  const end = to ?? newestNoted(md);
  if (!end) return [];
  return parseNotes(md)
    .filter((e) => e.text && compareTags(e.version, end) <= 0 && (from ? compareTags(e.version, from) > 0 : e.version === end))
    .sort((a, b) => compareTags(b.version, a.version));
}

/** The most urgent mark in that range: one important version in the middle makes the whole jump important. */
export const priorityBetween = (md, from, to = null) =>
  notesBetween(md, from, to).reduce((p, e) => (RANK[e.priority] > RANK[p] ? e.priority : p), 'normal');

/** Notes as chat or terminal text. One version: just its lines. Several: a line with the version above each. */
export const notesText = (notes) => (notes.length === 1 ? notes[0].text : notes.map((n) => `**${n.version}**\n${n.text}`).join('\n\n'));

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });

/**
 * This copy's engine updates, newest first: [{hash, rev, undone}]. `undone`: a later commit reverted it (by --undo, by hand, or because
 * the build failed), and that revert wasn't itself reverted.
 */
export function syncsIn(cwd) {
  let log;
  try { log = git(cwd, ['log', '-E', '--grep=^engine sync [0-9a-f]{7}$', '--grep=^This reverts commit [0-9a-f]{40}', '--format=%H%x1f%s%x1f%b%x1e']); } catch { return []; }
  const reverted = new Set(), out = [];
  for (const c of log.split('\x1e')) {
    const [hash, subject = '', body = ''] = c.trim().split('\x1f');
    if (!hash) continue;
    if (!reverted.has(hash)) for (const m of body.matchAll(/^This reverts commit ([0-9a-f]{40})/gm)) reverted.add(m[1]);
    const rev = subject.match(/^engine sync ([0-9a-f]{7})$/)?.[1];
    if (rev) out.push({ hash, rev, undone: reverted.has(hash) });
  }
  return out;
}

/** The release this repo was on at a commit (`<hash>`, or `<hash>^` for just before it), or null. */
export function versionAt(cwd, ref) {
  try { const v = JSON.parse(git(cwd, ['show', `${ref}:.engine-version`])).version; if (v) return v; } catch { /* no record there */ }
  try { return newestNoted(git(cwd, ['show', `${ref}:${NOTES_FILE}`])); } catch { return null; }
}
