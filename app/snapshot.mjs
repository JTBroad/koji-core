// Back up what git can't: archive/chats/ and the small files in state/ (not state/models/ or state/voice/).
// Usage: node app/snapshot.mjs [out-dir]            write koji-snapshot-<date>.tar.gz (default: ~/koji-snapshots)
//        node app/snapshot.mjs restore <file> [--to <dir>]   put the files back (default: this repo)
//        node app/snapshot.mjs list <file>          show what is inside
// No model calls, no network, no tar binary: plain Node (ustar + gzip).
// The tarball holds the signing key and the login secret, so it defaults to outside the repo. Keep it private.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCES = ['archive/chats', 'state'];
const SKIP = new Set(['state/models', 'state/voice']); // big downloads (voice, speech models); Status → Setup → Voice gets them again

function walk(rel, out) {
  if (SKIP.has(rel)) return;
  const abs = path.join(root, rel);
  let st;
  try { st = fs.statSync(abs); } catch { return; }
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(abs).sort()) walk(rel + '/' + name, out);
  } else if (st.isFile()) {
    out.push({ rel, abs, size: st.size, mtime: Math.floor(st.mtimeMs / 1000), mode: st.mode & 0o777 });
  }
}

const octal = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';

function header(name, size, mtime, mode) {
  const buf = Buffer.alloc(512);
  let prefix = '';
  let base = name;
  if (Buffer.byteLength(name) > 100) { // ustar: split at a slash into prefix (155) + name (100)
    const cut = name.lastIndexOf('/');
    if (cut < 1) throw new Error('path too long for tar: ' + name);
    prefix = name.slice(0, cut);
    base = name.slice(cut + 1);
    if (Buffer.byteLength(prefix) > 155 || Buffer.byteLength(base) > 100) throw new Error('path too long for tar: ' + name);
  }
  buf.write(base, 0, 100);
  buf.write(octal(mode, 8), 100);
  buf.write(octal(0, 8), 108);
  buf.write(octal(0, 8), 116);
  buf.write(octal(size, 12), 124);
  buf.write(octal(mtime, 12), 136);
  buf.write('        ', 148); // checksum placeholder: 8 spaces
  buf.write('0', 156); // regular file
  buf.write('ustar\0', 257);
  buf.write('00', 263);
  buf.write(prefix, 345, 155);
  let sum = 0;
  for (const b of buf) sum += b;
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
  return buf;
}

function pack(files) {
  const parts = [];
  for (const f of files) {
    const data = fs.readFileSync(f.abs);
    parts.push(header(f.rel, data.length, f.mtime, f.mode), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024)); // end-of-archive
  return zlib.gzipSync(Buffer.concat(parts), { level: 9 });
}

function* unpack(file) {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  for (let pos = 0; pos + 512 <= tar.length;) {
    const h = tar.subarray(pos, pos + 512);
    if (h.every((b) => b === 0)) return;
    const str = (a, n) => h.toString('utf8', a, a + n).split('\0')[0];
    const prefix = str(345, 155);
    const name = (prefix ? prefix + '/' : '') + str(0, 100);
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const mtime = parseInt(str(136, 12).trim() || '0', 8);
    pos += 512;
    if (str(156, 1) === '0' || str(156, 1) === '') yield { name, mtime, data: tar.subarray(pos, pos + size) };
    pos += Math.ceil(size / 512) * 512;
  }
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');

function snapshot(outDir) {
  const files = [];
  for (const s of SOURCES) walk(s, files);
  fs.mkdirSync(outDir, { recursive: true });
  const dest = path.join(outDir, `koji-snapshot-${stamp()}.tar.gz`);
  fs.writeFileSync(dest, pack(files), { mode: 0o600 });
  const bytes = fs.statSync(dest).size;
  console.log(`${dest}\n${files.length} files, ${(bytes / 1024).toFixed(0)} KB. Holds the signing key and login secret: keep it private.`);
  return dest;
}

function restore(file, to) {
  let n = 0;
  for (const e of unpack(file)) {
    const target = path.resolve(to, e.name);
    const ok = SOURCES.some((s) => e.name === s || e.name.startsWith(s + '/')) && !e.name.includes('..') && target.startsWith(path.resolve(to) + path.sep);
    if (!ok) { console.error('skipped unexpected path: ' + e.name); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.data);
    fs.utimesSync(target, e.mtime, e.mtime);
    n++;
  }
  console.log(`restored ${n} files into ${to}`);
}

export { snapshot, restore, unpack };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'restore') {
    if (!rest[0]) { console.error('usage: node app/snapshot.mjs restore <file> [--to <dir>]'); process.exit(1); }
    const i = rest.indexOf('--to');
    restore(path.resolve(rest[0]), i >= 0 ? path.resolve(rest[i + 1]) : root);
  } else if (cmd === 'list') {
    if (!rest[0]) { console.error('usage: node app/snapshot.mjs list <file>'); process.exit(1); }
    for (const e of unpack(path.resolve(rest[0]))) console.log(`${String(e.data.length).padStart(9)}  ${e.name}`);
  } else {
    const out = path.resolve(cmd || path.join(os.homedir(), 'koji-snapshots'));
    if (out.startsWith(root + path.sep)) console.error('note: that folder is inside the repo; the tarball holds secrets, so keep it out of git (state/ and archive/ are ignored, other folders are not).');
    snapshot(out);
  }
}
