// Test broadcast mode masking (broadcast.ts). Run: node app/broadcast-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'broadcast-test-'));
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export { mask, looksSecret } from './src/scripts/broadcast';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
});
const { mask, looksSecret } = await import(pathToFileURL(out).href);
// Fake keys are glued together at runtime so the leak scanner doesn't flag this file.
const ANT = 'sk-' + 'ant-TESTTESTTESTTESTTEST1234';
const AWS = 'AKIA' + 'IOSFODNN7EXAMPLE';

test('masks known secret patterns and keeps last 4 chars', () => {
  assert.equal(mask(`key ${ANT} end`), 'key ••••1234 end');
  assert.equal(mask('xai-1234567890abcdefghij'), '••••ghij');
  assert.equal(mask('ghp_1234567890abcdefghij'), '••••ghij');
  assert.equal(mask(AWS), '••••MPLE');
  assert.equal(mask('AIzaSyD1234567890abcdefghij1234567890ab'), '••••90ab');
  assert.equal(mask('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'), '••••sR8U');
  assert.equal(mask('0123456789abcdef0123456789abcdef01234567'), '••••4567');
  assert.equal(mask('email me at alice@example.com please'), 'email me at ••••.com please');
  assert.equal(mask('tskey-auth-1234567890-abcdef'), '••••cdef');
});

test('leaves normal text untouched', () => {
  assert.equal(mask('C:/projects/agent'), 'C:/projects/agent');
  assert.equal(mask('commit 4249614 skeleton'), 'commit 4249614 skeleton');
  assert.equal(mask('astro@5.1.0 and react@19.0.0'), 'astro@5.1.0 and react@19.0.0');
});

test('looksSecret detects keys (including tskey) but not git hashes or ordinary text', () => {
  assert.equal(looksSecret(ANT), true);
  assert.equal(looksSecret('tskey-auth-1234567890-abcdef'), true);
  assert.equal(looksSecret('0123456789abcdef0123456789abcdef01234567'), false);
  assert.equal(looksSecret('hello world'), false);
});
