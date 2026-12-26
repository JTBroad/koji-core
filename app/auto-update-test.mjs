// Checks app/auto-update.mjs (when a copy updates itself).
// Usage: node app/auto-update-test.mjs
import { decide, dueForCheck, isHot, newestTag, yankedTags, compareTags, isGitUrl, failureKind, checkFailsTooLong, CHECK_EVERY_MS, NORMAL_EVERY_MS, RETRY_FAILED_MS } from './auto-update.mjs';

let bad = 0;
const check = (name, ok) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); if (!ok) bad++; };
const now = Date.parse('2026-10-15T12:00:00Z');
const ago = (ms) => new Date(now - ms).toISOString();

check('core and important are hot, normal is not', isHot('core') && isHot('important') && !isHot('normal') && !isHot(undefined));
check('first check is due', dueForCheck({}, now));
check('a check 10 min ago is not due', !dueForCheck({ lastCheck: ago(600_000) }, now));
check('a check an hour ago is due', dueForCheck({ lastCheck: ago(CHECK_EVERY_MS) }, now));
check('up to date: nothing to do', !decide({ behind: false, rev: 'a', priority: 'core' }, {}, now).apply);
check('normal update, nothing tried lately: apply', decide({ behind: true, rev: 'a', priority: 'normal' }, {}, now).apply);
check('normal update, one applied an hour ago: wait', !decide({ behind: true, rev: 'a', priority: 'normal' }, { lastTried: ago(3600_000) }, now).apply);
check('normal update, one applied a day ago: apply', decide({ behind: true, rev: 'a', priority: 'normal' }, { lastTried: ago(NORMAL_EVERY_MS) }, now).apply);
check('core update goes in even if one was tried an hour ago', decide({ behind: true, rev: 'a', priority: 'core' }, { lastTried: ago(3600_000) }, now).apply);
check('important update goes in even if one was tried an hour ago', decide({ behind: true, rev: 'a', priority: 'important' }, { lastTried: ago(3600_000) }, now).apply);
check('a rev that failed an hour ago is not retried, even core', !decide({ behind: true, rev: 'a', priority: 'core' }, { failedRev: 'a', failedAt: ago(3600_000) }, now).apply);
check('a rev that failed a day ago is retried', decide({ behind: true, rev: 'a', priority: 'core' }, { failedRev: 'a', failedAt: ago(RETRY_FAILED_MS) }, now).apply);
check('a newer rev is tried even if an older one failed', decide({ behind: true, rev: 'b', priority: 'core' }, { failedRev: 'a', failedAt: ago(60_000) }, now).apply);
check('an undone version is not taken again, not even an important one', !decide({ behind: true, rev: 'a', priority: 'important', undone: true }, {}, now).apply);
check('a newer version is taken after an undone one', decide({ behind: true, rev: 'b', priority: 'normal' }, { failedRev: 'a', failedAt: '2099-01-01T00:00:00.000Z' }, now).apply);
check('the far-ahead mark an undo leaves keeps older updaters away too', !decide({ behind: true, rev: 'a', priority: 'core' }, { failedRev: 'a', failedAt: '2099-01-01T00:00:00.000Z' }, now).apply);
check('failures are told apart', failureKind('Build check failed, so the sync was reverted. See x') === 'build' && failureKind('Uncommitted changes in engine files here. Commit') === 'edits' && failureKind('Could not reach https://x: no') === 'reach' && failureKind('boom') === 'other');
const fails = (days, count) => checkFailsTooLong({ since: ago(days * 24 * 3600_000), count }, now);
check('a failing check is a task after 3 days and enough tries, not before', fails(3, 24) && !fails(2, 48) && !fails(5, 2) && !checkFailsTooLong(undefined, now));

const TAGS = ['v0.9.0', 'v0.10.1', 'v0.10.0', 'vnext', 'v1.0.0-rc1'].map((t, i) => `${i} refs/tags/${t}`).join(String.fromCharCode(10));
check('newest release tag is picked by number, not by text', newestTag(TAGS) === 'v0.10.1');
check('no release tags gives null', newestTag('a refs/tags/nightly') === null && newestTag('') === null);
const L = (...t) => t.map((x, i) => `${i} refs/tags/${x}`).join(String.fromCharCode(10));
check('a yanked newest tag is skipped, the older good one is chosen', newestTag(L('v0.1.0', 'v0.1.1', 'yanked/v0.1.1')) === 'v0.1.0');
check('a yank of an older tag changes nothing', newestTag(L('v0.1.0', 'v0.1.1', 'yanked/v0.1.0')) === 'v0.1.1');
check('no yank lines behaves as before', newestTag(L('v0.1.0', 'v0.1.1')) === 'v0.1.1');
check('every tag yanked gives null', newestTag(L('v0.1.0', 'yanked/v0.1.0')) === null);
check('a yank marker alone is never a release', newestTag(L('yanked/v0.9.0')) === null);
check('yankedTags lists the pulled versions', [...yankedTags(L('v0.1.0', 'v0.1.1', 'yanked/v0.1.1'))].join() === 'v0.1.1');
check('compareTags orders by number', compareTags('v0.9.0', 'v0.10.0') < 0 && compareTags('v1.0.0', 'v1.0.0') === 0 && compareTags('v0.2.0', 'v0.1.9') > 0);
check('git URLs are told from folders', isGitUrl('https://github.com/o/r') && isGitUrl('git@github.com:o/r.git') && isGitUrl('file:///tmp/r') && !isGitUrl('C:/Users/me/koji') && !isGitUrl('../koji') && !isGitUrl('library'));

if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('all passed');
