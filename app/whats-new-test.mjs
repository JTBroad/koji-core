// Checks what's new after an update: the notes file, and the thread the app posts to (lib/whats-new.ts), plus the task a
// failed update files (lib/engineupdate.ts). Throwaway folders only, no model calls. Run: node app/whats-new-test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parseNotes, notesBetween, priorityBetween, newestNoted, notesText, syncsIn, versionAt } from './whats-new.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'whats-new-'));
process.env.KOJI_HOME = tmp;
const git = (...a) => { const r = spawnSync('git', a, { cwd: tmp, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
git('init', '-q', '-b', 'main');
for (const [k, v] of [['user.name', 't'], ['user.email', 't@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', k, v);
fs.writeFileSync(path.join(tmp, '.gitignore'), 'state/\narchive/\n');
const out = path.join(tmp, 'state', 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/whats-new'; export * from './src/lib/engineupdate'; export * from './src/lib/chats'; export { listInbox, getItem, changeItem } from './src/lib/inbox';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const k = await import(pathToFileURL(out).href);
after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));

const MD = `# What's new\nFor editors: \`## vX.Y.Z\`.\n\n## v0.3.5\n- **Five:** Koji does five.\n\n## v0.3.4 (important)\n- **Four:** fixed.\n\n## v0.3.3\n- **Three.**\n- More.\n`;
const file = (f, text) => { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), text); };
const commit = (msg) => { git('add', '-A'); git('commit', '-q', '-m', msg); return git('rev-parse', 'HEAD'); };
let n = 0;
const sync = (version, md = MD) => { file('.engine-version', JSON.stringify({ version, n: ++n })); file('app/whats-new.md', md); return commit(`engine sync ${String(n).padStart(7, '0')}`); };
const thread = () => k.listChats().filter((c) => c.feed === 'whats-new');
const said = () => k.readMessages(thread()[0].id).map((m) => m.text);

test('the notes file: one version, a jump, an unknown start, urgent marks', () => {
  assert.deepEqual(parseNotes(MD).map((e) => [e.version, e.priority]), [['v0.3.5', 'normal'], ['v0.3.4', 'important'], ['v0.3.3', 'normal']]);
  assert.equal(newestNoted(MD), 'v0.3.5');
  assert.deepEqual(notesBetween(MD, 'v0.3.4').map((e) => e.version), ['v0.3.5']);
  assert.deepEqual(notesBetween(MD, 'v0.3.2', 'v0.3.4').map((e) => e.version), ['v0.3.4', 'v0.3.3']);
  assert.deepEqual(notesBetween(MD, null, 'v0.3.4').map((e) => e.version), ['v0.3.4'], 'where it came from is unknown: only the version it is on');
  assert.deepEqual(notesBetween(MD, 'v0.3.5'), []);
  assert.deepEqual(notesBetween('', 'v0.3.3'), []);
  assert.equal(priorityBetween(MD, 'v0.3.3'), 'important', 'an important version in the middle of a jump counts');
  assert.equal(priorityBetween(MD, 'v0.3.4'), 'normal');
  assert.equal(notesText(notesBetween(MD, 'v0.3.4')), '- **Five:** Koji does five.');
  assert.match(notesText(notesBetween(MD, 'v0.3.3')), /^\*\*v0\.3\.5\*\*\n- .*\n\n\*\*v0\.3\.4\*\*\n- /);
  assert.equal(newestNoted(MD.replace(/\n/g, '\r\n')), 'v0.3.5', 'Windows line ends');
});

test('the shipped notes file has lines for its newest version, 1 to 5 each', () => {
  for (const e of parseNotes(fs.readFileSync(path.join(here, 'whats-new.md'), 'utf8'))) {
    const lines = e.text.split('\n').length;
    assert.ok(e.text && lines <= 5, `${e.version} has ${lines} lines`);
  }
});

test('the main Koji and a brand-new copy hear nothing', () => {
  file('memory/a.md', 'a'); commit('start');
  assert.equal(k.postWhatsNew(), null);
  file('.engine-version', JSON.stringify({ version: 'v0.3.3' })); file('brain/soul.md', '# Max — Soul\n'); commit('onboarding: Max');
  assert.equal(k.postWhatsNew(), null);
  assert.equal(thread().length, 0);
});

let first;
test('an update posts once, from an old version that knew nothing of this, in the agent\'s own name', () => {
  first = sync('v0.3.5');
  assert.equal(k.postWhatsNew(), 'update');
  assert.equal(k.postWhatsNew(), null, 'a restart adds nothing');
  assert.equal(thread().length, 1);
  const [text] = said();
  assert.match(text, /^\*\*Updated to v0\.3\.5\*\* from v0\.3\.3/);
  assert.match(text, /Max does five/);
  assert.doesNotMatch(text, /Koji|v0\.3\.3\*\*\n/);
  assert.match(text, /Four/, 'versions it skipped are in it too');
  assert.equal(thread()[0].turns, 0);
  assert.equal(thread()[0].costUsd, 0);
});

test('a question there gets the notes as history', () => {
  const { prompt, sent } = k.withHandoff(thread()[0], thread()[0].harness, 'how does five work?');
  assert.equal(sent, 1);
  assert.match(prompt, /Max does five/);
  assert.match(prompt, /how does five work\?$/);
});

test('undone: said once, and syncsIn knows, whatever was committed since', () => {
  file('memory/note.md', 'a note'); commit('memory: a note');
  git('revert', '--no-edit', first);
  assert.deepEqual(syncsIn(tmp).map((s) => s.undone), [true]);
  assert.equal(k.canUndo(), null);
  assert.equal(k.postWhatsNew(), 'undo');
  assert.equal(k.postWhatsNew(), null);
  assert.match(said().at(-1), /^\*\*v0\.3\.5 is undone\.\*\* You're back on v0\.3\.3\./);
  const undo = git('rev-parse', 'HEAD');
  git('revert', '--no-edit', undo);
  assert.deepEqual(syncsIn(tmp).map((s) => s.undone), [false], 'the undo was undone');
  git('revert', '--no-edit', 'HEAD');
  assert.deepEqual(syncsIn(tmp).map((s) => s.undone), [true]);
});

test('the next update brings the thread back from the archive, with everything since the version it is on', () => {
  k.setArchived([thread()[0].id], true);
  sync('v0.3.6', MD.replace('## v0.3.5', '## v0.3.6\n- **Six.**\n\n## v0.3.5'));
  assert.equal(k.postWhatsNew(), 'update');
  assert.equal(thread().length, 1, 'the same thread');
  assert.ok(!thread()[0].archived);
  assert.match(said().at(-1), /Updated to v0\.3\.6\*\* from v0\.3\.3[\s\S]*Six[\s\S]*Five/);
  assert.deepEqual(k.canUndo(), { version: 'v0.3.6', back: 'v0.3.3' });
});

test('a build that failed and went straight back says nothing', () => {
  const h = sync('v0.3.7', MD.replace('## v0.3.5', '## v0.3.7\n- **Seven.**\n\n## v0.3.5'));
  git('revert', '--no-edit', h);
  file('memory/x.md', 'x'); commit('engine sync 0000009: reverted, build failed'); // the item's own commit is not an update
  const before = said().length;
  assert.equal(k.postWhatsNew(), null);
  assert.equal(k.postWhatsNew(), null);
  assert.equal(said().length, before);
});

test('switched off: no post, and switching it on again does not bring the old one', () => {
  k.setNewsOn(false);
  sync('v0.3.8', '## v0.3.8\n- **Eight.**\n');
  const before = said().length;
  assert.equal(k.postWhatsNew(), null);
  k.setNewsOn(true);
  assert.equal(k.postWhatsNew(), null);
  assert.equal(said().length, before);
});

test('two updates since the last start are one message; a version with no lines is quiet', () => {
  sync('v0.3.9', '## v0.3.9\n- **Nine.**\n\n## v0.3.8\n- **Eight.**\n');
  sync('v0.4.0', '## v0.4.0\n- **Ten.**\n\n## v0.3.9\n- **Nine.**\n\n## v0.3.8\n- **Eight.**\n');
  const before = said().length;
  assert.equal(k.postWhatsNew(), 'update');
  assert.equal(said().length, before + 1);
  assert.match(said().at(-1), /v0\.4\.0\*\* from v0\.3\.8[\s\S]*Ten[\s\S]*Nine/);
  sync('v0.4.1', '## v0.4.0\n- **Ten.**\n');
  assert.equal(k.postWhatsNew(), null);
});

test('a copy that follows a folder has no release number: the notes file stands in', () => {
  file('.engine-version', '{"source":"abc"}'); commit('x');
  assert.equal(versionAt(tmp, 'HEAD'), 'v0.4.0');
});

// ---- The task a failed update files, with a stand-in for sync-engine.mjs ----
const fake = (dry, apply) => file('app/sync-engine.mjs', `const a = process.argv.includes('--apply');\nconst r = a ? ${JSON.stringify(apply)} : ${JSON.stringify(dry)};\nif (r.err) { console.error(r.err); process.exit(1); }\nconsole.log(r.out);\n`);
const auto = path.join(tmp, 'state', 'engine-auto.json');
const pass = async (patch = {}) => { // one hourly pass, now
  const st = fs.existsSync(auto) ? JSON.parse(fs.readFileSync(auto, 'utf8')) : {};
  const { lastCheck, lastTried, failedAt, ...rest } = st;
  fs.writeFileSync(auto, JSON.stringify({ ...rest, ...patch }));
  await k.autoUpdate();
};
const tasks = () => k.listInbox().filter((i) => i.extra?.about === 'engine-update');
const dry = (o) => ({ out: JSON.stringify({ behind: true, rev: 'aaaaaaa', version: 'v0.5.0', priority: 'normal', ...o }) });

test('an update that cannot go in files one task, in plain words', async () => {
  file('state/engine-source.json', JSON.stringify({ path: tmp }));
  fake(dry(), { err: 'Uncommitted changes in engine files here. Commit or stash them first so the sync commit stays clean:\n M app/start.mjs' });
  await pass(); await pass();
  assert.equal(tasks().length, 1);
  assert.equal(tasks()[0].title, "Koji update v0.5.0 didn't go in");
  assert.equal(tasks()[0].for, 'user');
  assert.match(tasks()[0].body, /app\/start\.mjs/);
});

test('the next version failing too goes on the same open task; going in closes it', async () => {
  fake(dry({ rev: 'bbbbbbb', version: 'v0.5.1' }), { err: 'boom' });
  await pass();
  assert.equal(tasks().length, 1);
  assert.match(tasks()[0].updates.at(-1), /\(koji\): .*v0\.5\.1.*boom/);
  fake(dry({ rev: 'bbbbbbb', version: 'v0.5.1' }), { out: 'ok' });
  await pass();
  assert.equal(tasks()[0].status, 'done');
  assert.match(tasks()[0].updates.at(-1), /v0\.5\.1 went in/);
});

test('a broken build already has its own task; being offline halfway is not a failed version', async () => {
  fake(dry({ rev: 'ccccccc' }), { err: 'Build check failed, so the sync was reverted. See inbox/x.md.' });
  await pass();
  fake(dry({ rev: 'ddddddd' }), { err: 'Could not clone https://x: timeout' });
  await pass();
  assert.equal(tasks().filter((t) => t.status === 'open').length, 0);
  assert.notEqual(JSON.parse(fs.readFileSync(auto, 'utf8')).failedRev, 'ddddddd');
});

test('offline is quiet for 3 days, then one task, and it settles itself', async () => {
  fake({ err: 'Could not reach https://x: no network' }, {});
  await pass({ checkFails: undefined });
  assert.equal(tasks().filter((t) => t.status === 'open').length, 0);
  await pass({ checkFails: { since: new Date(Date.now() - 4 * 86400_000).toISOString(), count: 60 } });
  await pass();
  const open = tasks().filter((t) => t.status === 'open');
  assert.equal(open.length, 1);
  assert.match(open[0].title, /can't check for updates/);
  fake({ out: JSON.stringify({ behind: false, rev: 'x' }) }, {});
  await pass();
  assert.equal(tasks().filter((t) => t.status === 'open').length, 0);
  assert.equal(JSON.parse(fs.readFileSync(auto, 'utf8')).checkFails, undefined);
});
