// Tests for the new chat list's rules (lib/one-list.ts) and the rows the server builds for it (lib/task-rows.ts).
// Run: node app/one-list-test.mjs. Points KOJI_HOME at a throwaway folder, so the real inbox is never touched.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'one-list-test-'));
process.env.KOJI_HOME = tmp;
const at = (...p) => path.join(tmp, ...p);
for (const d of ['inbox', 'state', 'projects/live', 'projects/idle']) fs.mkdirSync(at(d), { recursive: true });
fs.writeFileSync(at('projects/live/project.md'), '---\nname: live\nstatus: active\npath: .\n---\n\nGoal.\n');
fs.writeFileSync(at('projects/idle/project.md'), '---\nname: idle\nstatus: paused\npath: .\n---\n\nGoal.\n');
const out = at('bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/one-list'; export * from './src/lib/task-rows'; export { readyItems } from './src/lib/heartbeat'; export { itemHash } from './src/lib/scan'; export { appendRun } from './src/lib/runs'; export { GET } from './src/pages/api/inbox';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['node-pty', 'sherpa-onnx-node', '@huggingface/transformers'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; import { fileURLToPath as __f } from 'node:url'; const require = __cr(import.meta.url); const __filename = __f(import.meta.url); const __dirname = '.';" },
});
const k = await import(pathToFileURL(out).href);
// The app code keeps timers alive, so the process has to be ended by hand, with its own count of failures.
let failed = 0;
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
after(() => { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); setTimeout(() => process.exit(failed), 200); });

const NOW = new Date(2026, 11, 22, 20, 0).getTime(); // a Tuesday, 8pm
const t = (slug, o = {}) => ({ slug, title: slug, created: '2026-12-01', for: 'user', status: 'open', at: '2026-12-01T00:00:00Z', project: '', run: null, hold: null, idle: false, ...o });
const bucket = (o) => k.bucketOf(t('x', o), NOW);

test('each task sits in one group', () => {
  assert.equal(bucket({}), 'needs');
  assert.equal(bucket({ remind: '2026-12-22T10:00' }), 'needs'); // its reminder passed
  assert.equal(bucket({ remind: '2026-12-23T10:00' }), 'upcoming');
  assert.equal(bucket({ remind: '2026-12-06T10:00', repeat: 'week' }), 'needs'); // a round nobody finished
  assert.equal(bucket({ status: 'later', until: '2027-01-01T09:00' }), 'upcoming');
  assert.equal(bucket({ status: 'later', until: '2027-01-01T09:00', remind: '2026-11-01T09:00' }), 'upcoming'); // the old reminder doesn't count
  assert.equal(bucket({ status: 'later' }), 'upcoming');
  assert.equal(bucket({ status: 'done' }), 'done');
  assert.equal(bucket({ for: 'koji' }), 'rest');
  assert.equal(bucket({ for: 'koji', remind: '2026-12-27T18:00', repeat: 'week' }), 'upcoming');
  assert.equal(bucket({ for: 'koji', remind: '2026-12-22T18:00' }), 'rest'); // due now: about to run
  assert.equal(bucket({ hold: 'waits on y' }), 'rest'); // nothing to answer yet
});

test('Status counts what the chat list shows under Needs you', () => {
  const put = (slug, fm) => fs.writeFileSync(at('inbox', slug + '.md'), `---\ntitle: ${slug}\ncreated: 2026-12-01\n${fm}\n---\n\nText.\n`);
  put('n-now', 'for: user\nstatus: open'); put('n-ahead', 'for: user\nstatus: open\nremind: "2026-12-30T18:00"'); put('n-passed', 'for: user\nstatus: open\nremind: "2026-12-20T18:00"');
  put('n-later', 'for: user\nstatus: later\nuntil: "2027-01-01T09:00"'); put('n-koji', 'for: koji\nstatus: open'); put('n-waits', 'for: user\nstatus: open\nafter: n-now'); put('n-busy', 'for: user\nstatus: open');
  assert.deepEqual(k.needsYou(new Set(['n-busy']), new Set(), NOW).map((i) => i.slug), ['n-passed', 'n-now']);
  for (const s of ['now', 'ahead', 'passed', 'later', 'koji', 'waits', 'busy']) fs.rmSync(at('inbox', `n-${s}.md`));
});

test('the round in hand counts, not the next one', () => {
  const next = { remind: '2026-12-27T19:30', repeat: 'week', owner: 'user' };
  assert.equal(bucket(next), 'needs'); // Koji handed it back with a question
  assert.equal(bucket({ ...next, for: 'koji' }), 'rest'); // Koji has this round
});

test('while a run is on it, or an answer waits, it is not the user’s turn', () => {
  for (const run of ['working', 'queued']) for (const o of [{}, { status: 'later', until: '2027-01-01T09:00' }]) assert.equal(bucket({ ...o, run }), 'rest');
});

test('Needs you: soonest deadline, then newest passed reminder, then oldest', () => {
  const g = k.groupTasks([
    t('old', { created: '2026-11-13' }), t('newer', { created: '2026-12-07' }),
    t('dec6', { remind: '2026-12-06T19:30' }), t('today', { remind: '2026-12-22T10:00' }),
    t('jan', { due: '2027-01-10' }), t('dec31', { due: '2026-12-31', remind: '2026-12-16T18:00' }),
  ], NOW);
  assert.deepEqual(g.needs.map((x) => x.slug), ['dec31', 'jan', 'today', 'dec6', 'old', 'newer']);
});

test('Upcoming: by time, and parked items back on one day share a line', () => {
  const g = k.groupTasks([
    ...['a', 'b', 'c'].map((s) => t(s, { status: 'later', until: '2027-01-01T09:00' })),
    t('grok', { status: 'later', until: '2027-02-12T18:00' }),
    t('plants', { remind: '2027-01-01T18:00' }), // a reminder that day keeps its own line
    t('frames', { for: 'koji', remind: '2026-12-27T18:00', repeat: 'week' }),
  ], NOW);
  assert.deepEqual(g.upcoming.map((l) => l.items.map((x) => x.slug).join()), ['frames', 'a,b,c', 'plants', 'grok']);
  assert.deepEqual([g.needs, g.rest], [[], []]);
});

test('why: red only for a deadline that is close', () => {
  const w = (o) => { const x = k.why(t('x', o), NOW); return [x.text, x.hot]; };
  assert.deepEqual(w({ due: '2026-12-31' }), ['9 days left', true]);
  assert.deepEqual(w({ due: '2026-12-23' }), ['1 day left', true]);
  assert.deepEqual(w({ due: '2026-12-22' }), ['Due today', true]);
  assert.deepEqual(w({ due: '2026-12-20' }), ['2 days late', true]);
  assert.deepEqual(w({ due: '2027-01-20' }), ['Due Jan 20', false]);
  assert.deepEqual(w({ remind: '2026-12-22T10:00' }), ['Since 10am', false]);
  assert.deepEqual(w({ remind: '2026-12-06T19:30' }), ['Since Dec 6', false]);
  assert.deepEqual(w({ created: '2026-12-22' }), ['New today', false]);
  assert.deepEqual(w({ created: '2026-12-07', remind: '2026-12-27T10:00', owner: 'user' }), ['Since Dec 7', false]);
});

test('times: short labels, tomorrow and next week', () => {
  const s = (y, m, d, h = 9) => k.shortWhen(new Date(y, m - 1, d, h).getTime(), NOW);
  assert.deepEqual([s(2026, 12, 22, 21), s(2026, 12, 23), s(2026, 12, 27, 18), s(2026, 12, 29), s(2027, 1, 1)], ['9pm', 'Tomorrow 9am', 'Sun 6pm', 'Dec 29', 'Jan 1']);
  assert.equal(k.tomorrow(NOW), '2026-12-23T09:00');
  assert.equal(k.nextWeek(NOW), '2026-12-28T09:00');
  assert.equal(k.nextWeek(new Date(2026, 11, 27, 12).getTime()), '2027-01-04T09:00'); // Sunday: tomorrow is Monday already
  assert.equal(k.nextWeek(new Date(2026, 11, 28, 12).getTime()), '2027-01-04T09:00');
});

const write = (slug, fm = {}, body = 'Body.') => fs.writeFileSync(at('inbox', `${slug}.md`),
  `---\n${Object.entries({ title: slug, for: 'koji', status: 'open', created: '2026-01-01', ...fm }).map(([a, b]) => `${a}: ${/:/.test(b) ? `"${b}"` : b}`).join('\n')}\n---\n\n${body}\n\n## Updates\n- 2026-01-01 (koji): filed.\n`);

test('the server’s rows: holds, runs, and work Koji already looked at', async () => {
  write('ready'); write('looked'); write('blocked', { after: 'ready', project: 'live' });
  write('paused', { project: 'idle' }); write('ask', { for: 'user', project: 'idle' }); write('ask-after', { for: 'user', after: 'ready' });
  write('due', { due: '2026-12-31', for: 'user' });
  k.appendRun({ id: 'r', job: 'beat', trigger: 'clock', harness: 'claude', model: 'm', started: new Date(Date.now() + 1000).toISOString(), items: ['looked'] });
  const rows = Object.fromEntries(k.taskRows(new Set(['blocked']), new Set(['ask'])).map((r) => [r.slug, r]));
  assert.deepEqual([rows.ready.hold, rows.ready.idle, rows.ready.run], [null, false, null]);
  assert.equal(rows.looked.idle, true);
  assert.equal(rows.blocked.run, 'working');
  assert.match(rows.blocked.hold, /waits on ready/);
  assert.match(rows.paused.hold, /paused/);
  assert.deepEqual([rows.ask.hold, rows.ask.run], [null, 'queued']); // a question still shows when its project is paused
  assert.match(rows['ask-after'].hold, /waits on ready/);
  assert.equal(rows.due.due, '2026-12-31');
  assert.deepEqual([k.markOf(rows.ready, 'K').text, k.markOf(rows.looked, 'K').text, k.markOf(rows.paused, 'K').text, k.markOf(rows.blocked, 'K').text], ['Queued', 'Paused', 'On hold', 'Working']);
  // What says Queued is what the heartbeat would take (it takes one per project path, so only "ready" is up)
  assert.deepEqual(k.readyItems().map((i) => i.slug), ['ready']);
});

test('search and the one-item view', async () => {
  write('find-me', { for: 'user', after: 'ready', choices: 'Yes | No' }, 'The word is marmalade.');
  assert.deepEqual(k.searchTasks('MARMALADE word'), ['find-me']);
  assert.deepEqual(k.searchTasks('  '), []);
  const get = async (q) => { const r = await k.GET({ url: new URL(`http://x/api/inbox${q}`) }); return [r.status, await r.json()]; };
  const [s, j] = await get('?slug=find-me');
  assert.equal(s, 200);
  assert.match(j.item.bodyHtml, /marmalade/);
  assert.deepEqual(j.item.waitsOn, [{ slug: 'ready', title: 'ready' }]);
  assert.ok(j.runDefault.model);
  assert.equal((await get('?slug=nope'))[0], 404);
  assert.ok((await get(''))[1].items.length > 5); // the Inbox page's full answer still works
});
