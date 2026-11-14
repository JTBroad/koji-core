// Test the Claude deny list for background runs (no model call). Run: node app/claude-deny-test.mjs
// Bundles the TS with esbuild into a temp folder and points KOJI_HOME at a throwaway instance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-deny-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/harnesses/claude';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { claudeCommand, CYCLE_TOOLS, SCAN_TOOLS } = await import(pathToFileURL(out).href);

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-deny-folder-'));
const writeSettings = (dir, file, allow) => {
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', file), JSON.stringify({ permissions: { allow } }));
};
// The rules that ended up in --disallowedTools, or null when the flag is absent.
const denied = (run) => {
  const { args } = claudeCommand({ prompt: 'x', model: 'm', effort: null, maxUsd: null, ...run });
  const i = args.indexOf('--disallowedTools');
  return i < 0 ? null : args[i + 1].split(',');
};

test('no settings files: nothing is denied', () => {
  assert.equal(denied({ allowedTools: CYCLE_TOOLS }), null);
});

test('repo settings: rules the run did not ask for are denied, rules it did ask for are kept', () => {
  writeSettings(tmp, 'settings.json', ['Bash(git add:*)', 'Read', 'PowerShell', 'Bash(git *)', 'NotebookEdit']);
  assert.deepEqual(denied({ allowedTools: CYCLE_TOOLS }), ['PowerShell', 'Bash(git *)', 'NotebookEdit']);
  assert.deepEqual(denied({ allowedTools: [] }), ['Bash(git add:*)', 'Read', 'PowerShell', 'Bash(git *)', 'NotebookEdit']);
});

test('local settings and the run folder count too; a broken file is skipped', () => {
  writeSettings(tmp, 'settings.local.json', ['Bash(npx wrangler deploy)']);
  writeSettings(folder, 'settings.local.json', ['WebFetch']);
  fs.mkdirSync(path.join(folder, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(folder, '.claude', 'settings.json'), '{ not json');
  assert.deepEqual(denied({ allowedTools: CYCLE_TOOLS, cwd: folder }),
    ['PowerShell', 'Bash(git *)', 'NotebookEdit', 'Bash(npx wrangler deploy)', 'WebFetch']);
});

test('scan runs keep the web tools they asked for', () => {
  assert.deepEqual(denied({ allowedTools: SCAN_TOOLS, cwd: folder }),
    ['PowerShell', 'Bash(git *)', 'NotebookEdit', 'Bash(npx wrangler deploy)']);
});

test('a rule the run already allows in another spelling, or a narrower one, is not denied', () => {
  writeSettings(tmp, 'settings.local.json', ['Bash(git add *)', "Bash(git commit -q -m 'x' *)", 'Bash(git push *)', 'Bash(gitk *)']);
  assert.deepEqual(denied({ allowedTools: CYCLE_TOOLS }), ['PowerShell', 'Bash(git *)', 'NotebookEdit', 'Bash(git push *)', 'Bash(gitk *)']);
});

// Guard rails for the shipped repo settings (deny beats allow: a broad rule there would break background runs).
// Reads .claude/settings.json, or the file in SHIPPED_SETTINGS to check a staged copy first. Skips if there is none.
const shippedFile = process.env.SHIPPED_SETTINGS ?? path.join(here, '..', '.claude', 'settings.json');
const shipped = fs.existsSync(shippedFile) ? JSON.parse(fs.readFileSync(shippedFile, 'utf8')).permissions.allow : null;
const commandWord = (rule) => /^(?:Bash|PowerShell)\(([^\s:)]+)/.exec(rule)?.[1];
const neededWords = new Set(CYCLE_TOOLS.map(commandWord).filter(Boolean)); // git, node, ls, date, grep

test('shipped settings: no bare Bash or PowerShell, no git or node rules, and no rule shares a command with a background run', (t) => {
  if (!shipped) return t.skip(`no settings file at ${shippedFile}`);
  for (const rule of shipped) {
    assert.ok(rule !== 'Bash' && rule !== 'PowerShell', `${rule} would deny the background runs' own commands`);
    // Decision: hand runs ask once for git and node. Keep them out even when the rule matches a background run exactly.
    assert.ok(!['git', 'node'].includes(commandWord(rule)), `${rule}: git and node stay out of the shipped file`);
    assert.ok(!neededWords.has(commandWord(rule)) || CYCLE_TOOLS.includes(rule),
      `${rule} would deny a background run's own ${commandWord(rule)} commands (deny beats allow)`);
  }
});

test('shipped settings: ls and grep use the exact rules background runs allow', (t) => {
  if (!shipped) return t.skip(`no settings file at ${shippedFile}`);
  assert.ok(shipped.includes('Bash(ls:*)') && shipped.includes('Bash(grep:*)'));
});
