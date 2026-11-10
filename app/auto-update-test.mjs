// Checks app/auto-update.mjs (when a copy updates itself).
// Usage: node app/auto-update-test.mjs
import { decide, dueForCheck, isHot, newestTag, isGitUrl, CHECK_EVERY_MS, NORMAL_EVERY_MS, RETRY_FAILED_MS } from './auto-update.mjs';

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

const TAGS = ['v0.9.0', 'v0.10.1', 'v0.10.0', 'vnext', 'v1.0.0-rc1'].map((t, i) => `${i} refs/tags/${t}`).join(String.fromCharCode(10));
check('newest release tag is picked by number, not by text', newestTag(TAGS) === 'v0.10.1');
check('no release tags gives null', newestTag('a refs/tags/nightly') === null && newestTag('') === null);
check('git URLs are told from folders', isGitUrl('https://github.com/o/r') && isGitUrl('git@github.com:o/r.git') && isGitUrl('file:///tmp/r') && !isGitUrl('C:/Users/me/koji') && !isGitUrl('../koji') && !isGitUrl('library'));

if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('all passed');
