// Test that the Claude model list follows Claude Code (no model call). Run: node app/models-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'models-test-'));
process.env.KOJI_HOME = tmp;
fs.mkdirSync(path.join(tmp, 'state'), { recursive: true });
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: {
    contents: "export * from './src/lib/models'; export { claudeCommand } from './src/lib/harnesses/claude'; export { modelEffort, effortFor } from './src/lib/control';",
    resolveDir: here, loader: 'ts',
  },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const m = await import(pathToFileURL(out).href);
const file = path.join(tmp, 'state', 'models.json');

test('Claude Code gets the family alias, not a version', () => {
  const args = m.claudeCommand({ prompt: 'hi', model: 'claude-fable-5-1', effort: 'high', maxUsd: null }).args;
  assert.equal(args[args.indexOf('--model') + 1], 'fable');
  const other = m.claudeCommand({ prompt: 'hi', model: 'some-custom-id', effort: null, maxUsd: null }).args;
  assert.equal(other[other.indexOf('--model') + 1], 'some-custom-id');
});

test('a message starting with a dash is not read as an option', () => {
  const sent = (prompt) => m.claudeCommand({ prompt, model: 'haiku', effort: null, maxUsd: null }).args[1];
  assert.equal(sent('- eggs\n- milk'), '\n- eggs\n- milk');
  assert.equal(sent('hi - there'), 'hi - there');
});

test('the list starts at the seed and includes Fable 5.2', () => {
  assert.deepEqual(m.routerModels(), ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']);
});

test('a newer model reported by Claude Code replaces the family entry, an older one does not', async () => {
  m.learnModel('claude-sonnet-5-6');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).sonnet, 'claude-sonnet-5-6');
  await new Promise((r) => setTimeout(r, 0));
  m.learnModel('claude-sonnet-5-1');
  m.learnModel('claude-unknown-9-9');
  m.learnModel(undefined);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).sonnet, 'claude-sonnet-5-6');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).unknown, undefined);
  assert.ok(m.routerModels().includes('claude-sonnet-5-6'));
  assert.ok(!m.routerModels().includes('claude-sonnet-5-5'));
});

test('saved older IDs read as the current one; other IDs are untouched', () => {
  assert.equal(m.canonicalModel('claude-sonnet-5-5'), 'claude-sonnet-5-6');
  assert.equal(m.canonicalModel('claude-fable-5-1'), 'claude-fable-5-2');
  assert.equal(m.canonicalModel('default'), 'default');
});

test('effort defaults follow the current IDs', () => {
  const e = m.modelEffort();
  assert.equal(e['claude-sonnet-5-6'], 'high');
  assert.equal(e['claude-opus-5-5'], 'medium');
  assert.equal(e['claude-sonnet-5-5'], undefined);
  assert.equal(m.effortFor('claude-sonnet-5-5', null), 'high'); // an old saved ID still gets its family's default
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
