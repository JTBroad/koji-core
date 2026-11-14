// Test the chat's "/" menu: which skills it lists and how "/name args" is rewritten (no model call). Run: node app/slash-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'slash-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/skills';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
});
const { listSkills, expandSlash } = await import(pathToFileURL(out).href);

const skill = (root, name, head) => {
  fs.mkdirSync(path.join(root, '.claude', 'skills', name), { recursive: true });
  fs.writeFileSync(path.join(root, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n${head}\n---\n\n# ${name}\n`);
};
skill(tmp, 'inbox', 'description: >\n  The shared to-do list. Use when the user says "add a todo".');
skill(tmp, 'hidden', 'description: Not for people.\nuser-invocable: false');
skill(tmp, 'memory', 'description: "Long-term memory."');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'slash-folder-'));
skill(folder, 'deploy', 'description: Ship it.');
skill(folder, 'memory', 'description: The folder\'s own memory.');

test('lists skills with a one-line description, folded text included', () => {
  assert.deepEqual(listSkills().map((s) => [s.name, s.description]), [['inbox', 'The shared to-do list.'], ['memory', 'Long-term memory.']]);
});
test('user-invocable: false stays off the menu', () => {
  assert.ok(!listSkills().some((s) => s.name === 'hidden'));
});
test("a folder chat sees the folder's skills first, and its copy wins on a shared name", () => {
  const list = listSkills(folder);
  assert.deepEqual(list.map((s) => s.name), ['deploy', 'memory', 'inbox']);
  assert.equal(list[1].description, "The folder's own memory.");
});
test('"/skill args" becomes a plain request any harness can follow', () => {
  const text = expandSlash("/inbox what's open");
  assert.match(text, /^Use the `inbox` skill \(.*\.claude\/skills\/inbox\/SKILL\.md\)\.\n\nwhat's open$/);
  assert.match(expandSlash('/inbox'), /SKILL\.md\)\.$/);
});
test('anything else is left alone', () => {
  for (const m of ['/nope do it', '/hidden', 'see /inbox', '/usr/bin/env node', 'hello']) assert.equal(expandSlash(m), m);
});
