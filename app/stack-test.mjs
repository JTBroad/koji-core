// Tests for the one-at-a-time stack: its order (lib/one-list.ts), answers held for Undo (lib/held.ts), and the server
// ignoring one that arrives twice (api/inbox.ts). Run: node app/stack-test.mjs. KOJI_HOME is a throwaway folder.
import { test, after, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stack-test-'));
process.env.KOJI_HOME = tmp;
const at = (...p) => path.join(tmp, ...p);
for (const d of ['inbox', 'state']) fs.mkdirSync(at(d), { recursive: true });
const out = at('bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/one-list'; export * from './src/lib/held'; export { POST } from './src/pages/api/inbox';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['node-pty', 'sherpa-onnx-node', '@huggingface/transformers'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __f } from 'node:url'; const require = __cr(import.meta.url); const __filename = __f(import.meta.url); const __dirname = '.';" },
});
const k = await import(pathToFileURL(out).href);
let failed = 0;
afterEach((t) => { mock.timers.reset(); if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
after(() => { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); setTimeout(() => process.exit(failed), 200); });

test('the stack: next, skipped, taken back, new ones, and the end', () => {
  let s = k.stackAt([], null, ['a', 'b', 'c']);
  assert.deepEqual([s.cur, s.list], ['a', ['a', 'b', 'c']]);
  s = k.stackAt(s.order, 'a', ['b', 'c']); // a answered
  assert.deepEqual([s.cur, s.list], ['b', ['b', 'c']]);
  assert.deepEqual(k.stackAt(s.order, 'a', ['a', 'b', 'c']).list, ['a', 'b', 'c']); // Undo: back in its place
  s = k.stackAt(s.order, 'c', ['b']); // b skipped, c answered: b is what's left
  assert.equal(s.cur, 'b');
  s = k.stackAt(s.order, 'b', ['urgent', 'b']); // a new one never pushes in front of what you're reading
  assert.deepEqual([s.cur, s.list], ['b', ['b', 'urgent']]);
  assert.deepEqual([k.stackAt(s.order, 'b', []).cur, k.stackAt(s.order, 'b', []).list], [null, []]);
  assert.equal(k.stackAt(s.order, null, ['a']).cur, 'a'); // all clear, then one comes back
});

const row = (slug, o = {}) => ({ slug, title: slug, created: '2026-12-01', for: 'user', status: 'open', at: 'T1', project: '', run: null, hold: null, idle: false, ...o });
const held = (slug, o = {}) => ({ id: `id-${slug}`, slug, title: slug, body: { action: 'answer', slug, text: 'yes', id: `id-${slug}` }, as: { run: 'queued' }, at: 'T1', by: k.HOLD_MS, ...o });
function setup(replies = []) {
  mock.timers.enable({ apis: ['setTimeout'] });
  const disk = new Map(), sent = [], settled = [];
  const h = k.holder({
    send: async (b) => { sent.push(b.slug); return replies.length ? replies.shift() : null; },
    store: { put: (x) => disk.set(x.id, x), drop: (id) => disk.delete(id), all: () => [...disk.values()] },
    changed: () => {}, settled: (x, e) => settled.push([x.slug, e]),
  });
  const calm = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  return { h, disk, sent, settled, calm, tick: async (ms) => { mock.timers.tick(ms); await calm(); } };
}

test('an answer waits, then goes out once', async () => {
  const { h, disk, sent, settled, tick } = setup();
  h.hold(held('a'));
  assert.equal(k.bucketOf(h.over([row('a')])[0], 0), 'rest'); // off your list at once
  await tick(k.HOLD_MS - 1);
  assert.deepEqual([sent.length, disk.size], [0, 1]);
  await tick(1);
  assert.deepEqual([sent, disk.size, settled], [['a'], 0, [['a', null]]]);
  h.sendNow(); await tick(60_000);
  assert.equal(sent.length, 1);
  assert.equal(h.undo('id-a'), false); // too late, and it says so
});

test('an answered question does not come back from rows asked for before it arrived', async () => {
  const { h, calm } = setup();
  const where = (...o) => k.bucketOf(h.over([row('a')], ...o)[0], 0);
  const before = h.arrived();
  h.hold(held('a')); h.hold(held('b')); await calm(); // a is in, b waits
  assert.equal(where(), 'rest'); // redrawn from the old rows
  assert.equal(where(before), 'rest'); // a list that was already on its way
  assert.equal(where(h.arrived()), 'needs'); // asked for after: what the server says counts
  assert.equal(where(), 'needs');
  h.hold(held('a')); h.undo('id-a'); // answered again, taken back
  assert.equal(where(), 'needs');
});

test('Undo sends nothing and leaves nothing', async () => {
  const { h, disk, sent, tick } = setup();
  h.hold(held('a'));
  assert.equal(h.undo('id-a'), true);
  assert.equal(k.bucketOf(h.over([row('a')])[0], 0), 'needs');
  await tick(60_000);
  assert.deepEqual([sent, disk.size], [[], 0]);
});

test('the next answer sends the one before; Undo is for the newest', async () => {
  const { h, sent, calm, tick } = setup();
  h.hold(held('a')); h.hold(held('b')); await calm();
  assert.deepEqual(sent, ['a']);
  assert.equal(h.undo('id-a'), false);
  assert.equal(h.undo('id-b'), true);
  await tick(60_000);
  assert.deepEqual(sent, ['a']);
});

test('leaving sends it at once; opening another thread does not', async () => {
  const { h, sent, calm } = setup();
  h.hold(held('a'));
  h.sendNow('other'); await calm();
  assert.deepEqual(sent, []);
  h.sendNow('a'); await calm();
  assert.deepEqual(sent, ['a']);
});

test('no signal: tries again, then hands the answer back', async () => {
  const a = setup(['offline', null]);
  a.h.hold(held('a')); await a.tick(k.HOLD_MS); await a.tick(1500);
  assert.deepEqual([a.sent.length, a.settled], [2, [['a', null]]]);
  mock.timers.reset();
  const b = setup(['offline', 'offline', 'offline']);
  b.h.hold(held('b')); await b.tick(k.HOLD_MS); await b.tick(1500);
  assert.equal(k.bucketOf(b.h.over([row('b')])[0], 0), 'rest'); // still trying
  await b.tick(4000);
  assert.deepEqual([b.sent.length, b.settled, b.disk.size], [3, [['b', 'Could not reach the app']], 0]);
  assert.equal(k.bucketOf(b.h.over([row('b')])[0], 0), 'needs');
  mock.timers.reset();
  const c = setup([{ error: 'That choice is no longer on this item.' }]);
  c.h.hold(held('c')); await c.tick(60_000);
  assert.deepEqual([c.sent.length, c.settled], [1, [['c', 'That choice is no longer on this item.']]]); // a no is a no
});

test('a page that closed mid-answer: the next visit sends it only if it never arrived', async () => {
  const { h, disk, sent, calm } = setup();
  for (const s of ['lost', 'arrived', 'running', 'done', 'gone']) disk.set(`id-${s}`, held(s, { by: 1000 }));
  disk.set('id-tab', held('tab', { by: 50_000 }));
  const rows = [row('lost'), row('arrived', { at: 'T2' }), row('running', { run: 'working' }), row('done', { status: 'done' }), row('tab')];
  const r = h.leftovers(rows, 45_000);
  assert.deepEqual(r.sent.map((x) => x.slug), ['lost']);
  assert.equal(r.again, 15_000); // another tab may still be offering its Undo
  await calm();
  assert.deepEqual([sent, [...disk.keys()]], [['lost'], ['id-tab']]);
  assert.deepEqual(h.leftovers(rows, 45_000).sent, []); // and not twice
});

test('the server does the same answer once, and a refused one can be sent again', async () => {
  const file = () => fs.readFileSync(at('inbox', 'weekly.md'), 'utf8');
  const write = (x = '') => fs.writeFileSync(at('inbox', 'weekly.md'), `---\ntitle: weekly\ncreated: 2026-01-01\nfor: user\nstatus: open\n${x}---\n\nBody.\n\n## Updates\n- 2026-01-01 (koji): filed.\n`);
  const post = async (b) => { const r = await k.POST({ request: new Request('http://x/', { method: 'POST', body: JSON.stringify(b) }) }); return [r.status, await r.json()]; };
  write();
  const later = (id) => post({ action: 'change', slug: 'weekly', status: 'later', until: '2030-01-01T09:00', id });
  assert.equal((await later('one'))[0], 200);
  assert.match(file(), /^status: later/m);
  write(); // brought back meanwhile
  assert.equal((await later('one'))[1].repeat, true);
  assert.match(file(), /^status: open/m); // the late copy changed nothing
  assert.equal((await later('two'))[1].repeat, undefined);
  assert.equal((await post({ action: 'change', slug: 'nope', status: 'done', id: 'three' }))[0], 404);
  assert.equal((await post({ action: 'change', slug: 'weekly', status: 'done', id: 'three' }))[1].repeat, undefined);
  assert.match(file(), /^status: done/m);
});
