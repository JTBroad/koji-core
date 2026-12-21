// Test reach-out rules (reachout.ts). Run: node app/reach-out-test.mjs
// Points KOJI_HOME at a throwaway instance, so the real brain/reach-out.md and state are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reach-out-test-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/reachout';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
});
const { KOJI_SOURCES, reachOutRules, sentToday, countOne } = await import(pathToFileURL(out).href);

const file = path.join(tmp, 'brain', 'reach-out.md');
const stateFile = path.join(tmp, 'state', 'reach-out.json');

test('missing file returns defaults', () => {
  assert.deepEqual(reachOutRules(), { maxPerDay: 3, holdInQuiet: true });
});

test('parses none, no, and inline comments', () => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '---\nmax_pushes_per_day: none\nhold_in_quiet_hours: no\n---\n');
  assert.deepEqual(reachOutRules(), { maxPerDay: null, holdInQuiet: false });

  fs.writeFileSync(file, '---\nmax_pushes_per_day: 3   # comment\nhold_in_quiet_hours: yes # keep quiet\n---\n');
  assert.deepEqual(reachOutRules(), { maxPerDay: 3, holdInQuiet: true });
});

test('counts pushes per day and resets on a new day', () => {
  const tz = 'UTC';
  assert.equal(sentToday(tz), 0);
  countOne(tz);
  countOne(tz);
  assert.equal(sentToday(tz), 2);

  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ day: '2020-01-01', count: 9 }));
  assert.equal(sentToday(tz), 0);
});

test('excludes chat from KOJI_SOURCES and handles invalid timeZone', () => {
  assert.equal(KOJI_SOURCES.includes('chat'), false);
  assert.equal(typeof sentToday('Not/A_Real_Zone'), 'number');
});
