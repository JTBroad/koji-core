// Test which Copilot runs get the built-in browser-use server (no model call). Run: node app/copilot-browser-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-browser-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/harnesses/index';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { ADAPTERS } = await import(pathToFileURL(out).href);

const args = (run) => ADAPTERS.copilot.command({ prompt: 'x', model: 'claude-sonnet-5-5', effort: null, maxUsd: null, tools: 'scan', ...run });
const session = { id: 'abc', first: true };

test('a chat keeps the browser server, allows its tools, and still drops the GitHub servers', () => {
  const a = args({ session });
  assert.ok(!a.includes('--disable-builtin-mcps'));
  assert.ok(a.includes('--allow-tool=browser-use'));
  const off = a.flatMap((x, i) => (x === '--disable-mcp-server' ? [a[i + 1]] : []));
  assert.deepEqual(off, ['github-mcp-server', 'githubiq']);
});

test('a background run (no session) gets no browser', () => {
  const a = args({});
  assert.ok(a.includes('--disable-builtin-mcps'));
  assert.ok(!a.includes('--allow-tool=browser-use'));
});

test('an answer-only chat gets no browser', () => {
  const a = args({ session, tools: 'none' });
  assert.ok(a.includes('--disable-builtin-mcps'));
  assert.ok(!a.includes('--allow-tool=browser-use'));
});

test('a chat can read the newest installed plugin skill folder; background runs and missing plugins add nothing', () => {
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-pkg-'));
  const pkg = process.platform === 'win32' ? path.join(fake, 'copilot', 'pkg') : path.join(fake, '.copilot', 'pkg');
  const skill = (v) => path.join(pkg, 'plat', v, 'plugins', 'browser-use', 'skills', 'browser-use');
  const saved = { LOCALAPPDATA: process.env.LOCALAPPDATA, XDG_STATE_HOME: process.env.XDG_STATE_HOME };
  process.env.LOCALAPPDATA = fake; process.env.XDG_STATE_HOME = fake;
  try {
    const dirsOf = (a) => a.flatMap((x, i) => (x === '--add-dir' ? [a[i + 1]] : []));
    assert.deepEqual(dirsOf(args({ session })), [], 'no plugin installed: no extra folder');
    for (const v of ['1.0.9', '1.0.114', '1.0.20']) { fs.mkdirSync(skill(v), { recursive: true }); fs.writeFileSync(path.join(skill(v), 'SKILL.md'), 'x'); }
    fs.mkdirSync(path.join(pkg, 'plat', '1.0.200'), { recursive: true }); // newer, but without the plugin
    assert.deepEqual(dirsOf(args({ session })), [skill('1.0.114')]);
    assert.deepEqual(dirsOf(args({})), [], 'background run');
    assert.deepEqual(dirsOf(args({ session, tools: 'none' })), [], 'answer-only chat');
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(fake, { recursive: true, force: true });
  }
});
