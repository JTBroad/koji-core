// Round-trip test for app/snapshot.mjs: snapshot the real folders, restore into a scratch dir, diff every file.
// Usage: node app/snapshot-test.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { snapshot, restore } from './snapshot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-snap-'));
const hash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const list = (base, rel, out = []) => {
  const abs = path.join(base, rel);
  if (!fs.existsSync(abs)) return out;
  for (const n of fs.readdirSync(abs)) {
    const r = rel + '/' + n;
    if (r === 'state/models' || r === 'state/voice') continue;
    fs.statSync(path.join(base, r)).isDirectory() ? list(base, r, out) : out.push(r);
  }
  return out;
};

try {
  const want = [...list(root, 'archive/chats'), ...list(root, 'state')];
  const log = console.log; console.log = () => {};
  const tarball = snapshot(path.join(tmp, 'out'));
  console.log = log;
  const to = path.join(tmp, 'restored');
  console.log = () => {}; restore(tarball, to); console.log = log;
  let bad = 0;
  for (const rel of want) {
    if (!fs.existsSync(path.join(root, rel))) continue; // a live file that went away meanwhile (another test's throwaway chat)
    const got = path.join(to, rel);
    if (!fs.existsSync(got)) { console.error('missing: ' + rel); bad++; }
    else if (hash(got) !== hash(path.join(root, rel)) && !/state\/(runs\.jsonl|chats\.json|usage\.json|control\.json|[a-z0-9-]+\.json)$/.test(rel)) { console.error('differs: ' + rel); bad++; }
  }
  if (fs.existsSync(path.join(to, 'state/models'))) { console.error('state/models should be skipped'); bad++; }
  // a path over 100 bytes must survive the ustar prefix split
  const longRel = 'state/' + 'd'.repeat(60) + '/' + 'f'.repeat(90) + '.txt';
  const longAbs = path.join(root, longRel);
  fs.mkdirSync(path.dirname(longAbs), { recursive: true });
  fs.writeFileSync(longAbs, 'long path ok');
  try {
    const log2 = console.log; console.log = () => {};
    const t2 = snapshot(path.join(tmp, 'out2')); restore(t2, path.join(tmp, 'restored2'));
    console.log = log2;
    if (!fs.existsSync(path.join(tmp, 'restored2', longRel))) { console.error('long path lost'); bad++; }
  } finally { fs.rmSync(path.join(root, 'state', 'd'.repeat(60)), { recursive: true, force: true }); }
  console.log(bad ? `FAIL: ${bad} problem(s)` : `ok: ${want.length} files round-tripped`);
  process.exitCode = bad ? 1 : 0;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
