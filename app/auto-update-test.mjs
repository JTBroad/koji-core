// Checks app/auto-update.mjs (when a copy updates itself) and the replay guard in app/library.mjs.
// Usage: node app/auto-update-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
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

// Replay guard: a signed bundle older than the copy's `built` is refused; a newer one is taken.
// fetchEngine verifies against app/library-key.pub, so this part needs the signing key, which only the main Koji has.
const keyFile = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'state', 'library-key.pem');
if (!fs.existsSync(keyFile)) {
  console.log('skip replay-guard test: no state/library-key.pem here (only the main Koji has it)');
} else {
  const { fetchEngine } = await import('./library.mjs');
  const key = crypto.createPrivateKey(fs.readFileSync(keyFile));
  const BLOB = Buffer.from('hi');
  const HASH = crypto.createHash('sha256').update(BLOB).digest('hex');
  const mk = (built) => {
    const body = Buffer.from(JSON.stringify({ source: 'a'.repeat(40), date: '2026-10-15', built, priority: 'core', files: { 'x.txt': HASH }, seed: {} }));
    return { body, sig: crypto.sign(null, body, key).toString('base64') };
  };
  let served = mk('2026-10-15T10:00:00.000Z');
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('manifest.json')) res.end(served.body);
    else if (req.url.endsWith('manifest.sig')) res.end(served.sig);
    else if (req.url.endsWith(HASH)) res.end(BLOB);
    else { res.statusCode = 404; res.end(); }
  }).listen(0);
  const url = `http://127.0.0.1:${server.address().port}`;
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-auto-'));
  try {
    fs.writeFileSync(path.join(copy, '.engine-version'), JSON.stringify({ built: '2026-10-15T11:00:00.000Z' }));
    const older = await fetchEngine(copy, url).then(() => 'taken', (e) => e.message);
    check('an older signed bundle is refused', /older than the one this copy has/.test(older));
    fs.writeFileSync(path.join(copy, '.engine-version'), JSON.stringify({ built: '2026-10-15T09:00:00.000Z' }));
    const dir = await fetchEngine(copy, url);
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    check('a newer bundle is taken and its priority is kept', m.priority === 'core' && m.built === '2026-10-15T10:00:00.000Z');
  } finally {
    server.close();
    fs.rmSync(copy, { recursive: true, force: true });
  }
}
if (bad) { console.error(`${bad} failed`); process.exit(1); }
console.log('all passed');
