// When does a copy bring in an engine update on its own? Pure decisions, no I/O, so they can be tested (auto-update-test.mjs).
// The app (src/lib/engineupdate.ts) checks every CHECK_EVERY_MS. An update marked core or important (the bundle's
// `priority`, set by a `core:` or `important:` commit subject at publish time, or a mark in app/whats-new.md) is tried at once. A normal one is tried
// too, but at most once a day. An update that failed (conflict-free but unwritable, or reverted for a broken build) is
// not retried for a day, so a bad release can't loop. One that was undone here waits for a newer version.
export const CHECK_EVERY_MS = 3600_000;
export const NORMAL_EVERY_MS = 24 * 3600_000;
export const RETRY_FAILED_MS = 24 * 3600_000;

/** Where a copy looks for engine updates when nothing else is set: the base repo. Its releases are tags like v0.1.0. */
export const CORE_URL = 'https://github.com/JTBroad/koji-core';
/** A git URL (https://, ssh://, git://, file://, or git@host:path), as opposed to a folder on this machine. */
export const isGitUrl = (s) => /^(https?|ssh|git|file):\/\//i.test(s) || /^[\w.-]+@[\w.-]+:/.test(s);
/** Release tags that were pulled: a tag `yanked/vX.Y.Z` next to `vX.Y.Z` (delete it to un-yank). From `git ls-remote --tags --refs` or `git show-ref --tags` output. */
export const yankedTags = (lsRemote) => new Set([...String(lsRemote).matchAll(/refs\/tags\/yanked\/(v\d+\.\d+\.\d+)$/gm)].map((m) => m[1]));
/** The newest release tag in `git ls-remote --tags --refs` output (vMAJOR.MINOR.PATCH only), skipping yanked ones, or null. */
export function newestTag(lsRemote) {
  const yanked = yankedTags(lsRemote);
  const tags = [...String(lsRemote).matchAll(/refs\/tags\/(v(\d+)\.(\d+)\.(\d+))$/gm)].filter((m) => !yanked.has(m[1])).map((m) => ({ tag: m[1], n: [m[2], m[3], m[4]].map(Number) }));
  tags.sort((a, b) => b.n[0] - a.n[0] || b.n[1] - a.n[1] || b.n[2] - a.n[2]);
  return tags[0]?.tag ?? null;
}
/** -1, 0 or 1: is release tag `a` older than, the same as, or newer than `b`? */
export const compareTags = (a, b) => {
  const [x, y] = [a, b].map((t) => t.slice(1).split('.').map(Number));
  return Math.sign(x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
};

export const isHot = (priority) => priority === 'core' || priority === 'important';

const since = (iso, now) => (iso ? now - Date.parse(iso) : Infinity);

/** Time to look at the source again? `st` is the saved status ({lastCheck}). */
export const dueForCheck = (st, now = Date.now()) => since(st.lastCheck, now) >= CHECK_EVERY_MS;

/**
 * `j` is sync-engine's dry run ({behind, rev, version, priority, undone}); `st` the saved status ({lastTried, failedRev, failedAt}).
 * Returns {apply: boolean, why}.
 */
export function decide(j, st, now = Date.now()) {
  if (!j.behind) return { apply: false, why: 'up to date' };
  if (j.undone) return { apply: false, why: `${j.version ?? j.rev} was undone here, waiting for a newer version` };
  if (st.failedRev === j.rev && since(st.failedAt, now) < RETRY_FAILED_MS) return { apply: false, why: `${j.rev} failed earlier, waiting a day before trying again` };
  if (!isHot(j.priority) && since(st.lastTried, now) < NORMAL_EVERY_MS) return { apply: false, why: 'one normal update a day; this one waits' };
  return { apply: true, why: isHot(j.priority) ? `${j.priority} update, trying now` : 'normal update, trying now' };
}

/** Why did a sync not go in? From its output. 'build' already filed its own task; 'reach' is usually just being offline. */
export function failureKind(out) {
  if (/Build check failed, so the sync was reverted/.test(out)) return 'build';
  if (/Uncommitted changes in engine files/.test(out)) return 'edits';
  if (/Could not (reach|clone) |source isn't reachable/.test(out)) return 'reach';
  return 'other';
}

/** A check that can't get through is only worth a task after 3 days of it, and enough tries that the machine wasn't just off. */
export const CHECK_FAILS_MS = 3 * 24 * 3600_000;
export const CHECK_FAILS_MIN = 24;
export const checkFailsTooLong = (f, now = Date.now()) => !!f && f.count >= CHECK_FAILS_MIN && now - Date.parse(f.since) >= CHECK_FAILS_MS;
