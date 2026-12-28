// The OpenCode harness: what it may run, how a chat's turns are started, and how its output is read. No model call,
// and OpenCode doesn't have to be installed. Run: node app/opencode-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const APP = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-opencode-test-'));
process.env.KOJI_HOME = tmp;
fs.mkdirSync(path.join(tmp, 'state'));
fs.writeFileSync(path.join(tmp, 'state', 'opencode-models.json'), JSON.stringify({ at: Date.now(), models: ['local/m'] }));
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('pass', name); };

try {
  const { permissions, shared, kojiSkills } = await import('./opencode-run.mjs');
  // OpenCode's own rule: the last match wins, * is anything, and a pattern ending in " *" also matches with no arguments.
  const hit = (pat, s) => new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*').replace(/ \[\\s\\S\]\*$/, '( [\\s\\S]*)?') + '$').test(s);
  const effect = (rules, action, res) => rules.filter((r) => hit(r.action, action) && hit(r.resource, res)).at(-1)?.effect ?? 'allow';

  test('allowed and refused commands', () => {
    const p = permissions('scan', ['C:\\x\\y']);
    for (const c of ['git status', 'git commit -m "x" -- a.md', 'ls', 'rg "a|b" memory/', 'node app/up.mjs "why"']) assert.equal(effect(p, 'shell', c), 'allow', c);
    for (const c of ['git push', 'git push origin main', 'rm -rf x', 'ls > a.txt', 'cat a >> C:/b', 'node evil.mjs', 'gitx status', 'curl https://x', 'git reset --hard']) assert.equal(effect(p, 'shell', c), 'ask', c);
    assert.equal(effect(p, 'external_directory', 'C:/x/y/*'), 'allow');
    assert.equal(effect(p, 'external_directory', 'C:/x/other/*'), 'ask');
    assert.equal(effect(p, 'webfetch', 'https://a'), 'allow');
    assert.equal(effect(p, 'edit', 'memory/a.md'), 'allow');
    assert.equal(effect(p, 'automation_create', 'x'), 'deny');
    assert.equal(effect(p, 'edit', 'C:/x/y/a.md'), 'allow');
    assert.equal(effect(p, 'edit', 'C:/elsewhere'), 'ask');
  });
  test('background cycles get no web, and "none" gets nothing', () => {
    assert.equal(effect(permissions('cycle'), 'webfetch', 'https://a'), 'deny');
    for (const a of ['shell', 'read', 'edit', 'webfetch']) assert.equal(effect(permissions('none'), a, 'x'), 'deny');
  });
  test('only Koji\'s skills, and only in the Koji folder', () => {
    fs.mkdirSync(path.join(tmp, '.claude', 'skills', 'memory'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '.claude', 'skills', 'memory', 'SKILL.md'), 'x');
    assert.deepEqual(kojiSkills(tmp, tmp), ['memory']);
    assert.equal(kojiSkills(tmp, os.tmpdir()), null);
    const p = permissions('scan', [], ['memory']);
    assert.equal(effect(p, 'skill', 'memory'), 'allow');
    assert.equal(effect(p, 'skill', 'other'), 'deny');
  });
  test('provider limits and the search provider are read from opencode.jsonc, comments and all', () => {
    assert.equal(shared(tmp), null);
    fs.writeFileSync(path.join(tmp, 'opencode.jsonc'), '{\n  "$schema": "https://opencode.ai/config.json",\n  // why\n  "policies": [{ "action": "provider.use", "resource": "*", "effect": "deny" },],\n}');
    assert.equal(shared(tmp).policies[0].effect, 'deny');
    assert.ok(!('websearch' in shared(tmp)));
    fs.writeFileSync(path.join(tmp, 'opencode.jsonc'), '{ "websearch": false }');
    assert.deepEqual(shared(tmp), { websearch: false });
    // Unset, OpenCode stops to ask on the first search, and a run from the app fails.
    // A copy has no opencode.jsonc until its user writes one, so there is only something to check where the file is.
    const own = shared(path.join(APP, '..'));
    if (own) assert.notEqual(own.websearch, undefined);
  });

  const out = path.join(tmp, 'h.mjs');
  await build({ entryPoints: [path.join(APP, 'src/lib/harnesses/index.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } });
  const { ADAPTERS, HARNESS_IDS } = await import(pathToFileURL(out).href);
  const oc = ADAPTERS.opencode;
  const opts = (r) => { const a = oc.command({ model: 'local/m', effort: null, tools: 'scan', maxUsd: null, prompt: '- hi\ntwo', ...r }); return { ...JSON.parse(a[1]), prompt: a[2] }; };

  test('it is in the harness list', () => assert.ok(HARNESS_IDS.includes('opencode')));
  test('first turn, later turn, side chat', () => {
    const one = opts({ session: { id: 'abc', first: true } });
    assert.equal(one.session, 'ses_abc'); assert.equal(one.fork, false); assert.match(one.prompt, /OpenCode note[\s\S]*- hi\ntwo$/);
    const two = opts({ session: { id: 'ses_abc', first: false } });
    assert.equal(two.session, 'ses_abc'); assert.equal(two.prompt, '- hi\ntwo');
    const side = opts({ session: { id: 'new', first: true, forkFrom: 'ses_abc' } });
    assert.equal(side.session, 'ses_abc'); assert.equal(side.fork, true);
  });
  const read = (chat, lines) => { const st = { chat }; const ps = lines.map((l) => oc.parse(JSON.stringify(l), st)); return { ps, done: ps.at(-1).done, text: ps.map((p) => p.delta ?? '').join('') }; };
  const text = (t) => ({ type: 'text', part: { text: t } });
  const step = (input) => ({ type: 'step_finish', part: { cost: 0, tokens: { input, output: 5, cache: { read: 0, write: 0 } } } });
  test('a chat reply streams, keeps every block, and says which session it was', () => {
    const r = read(true, [{ type: 'delta', text: 'One', part: 'a:0' }, text('One'), { type: 'tool_use', part: { tool: 'read', state: { status: 'completed', input: { path: 'a.md' } } } }, step(10),
      { type: 'delta', text: 'Two', part: 'b:0' }, text('Two'), step(20), { type: 'end', code: 0, sessionID: 'ses_x' }]);
    assert.equal(r.text, 'One\n\nTwo');
    assert.equal(r.ps[2].line, '→ read: a.md');
    assert.deepEqual(r.done, { ok: true, costUsd: null, text: 'One\n\nTwo', sessionId: 'ses_x', ctx: 25 });
  });
  test('a job keeps only its last answer', () => assert.equal(read(false, [text('Working'), text('Done'), { type: 'end', code: 0 }]).done.text, 'Done'));
  test('a refused command says so', () => {
    const r = read(true, [{ type: 'tool_use', part: { tool: 'shell', state: { status: 'error', input: { command: 'git push' }, error: 'This non-interactive run cannot ask the user for permission, so the request was rejected.' } } }]);
    assert.equal(r.ps[0].line, 'denied: shell: git push'.replace('denied: ', 'denied '));
  });
  test('a failed run carries its reason', () => {
    const r = read(true, [{ type: 'error', error: { message: 'The local model isn\'t running.' } }, { type: 'end', code: 1 }]);
    assert.equal(r.done.ok, false); assert.match(r.done.text, /isn't running/);
  });
  test('a run that fails after some words still says why', () => {
    const r = read(true, [text('Checking now.'), { type: 'error', sessionID: 'ses_x', error: { message: 'Cancelled a request for input' } }, { type: 'end', code: 1 }]);
    assert.equal(r.done.ok, false); assert.equal(r.done.text, 'Cancelled a request for input\n\nChecking now.');
  });
  console.log(`${n} passed`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
