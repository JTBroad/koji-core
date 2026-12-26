// Tests for Later's return date and repeats that stay one file (lib/inbox.ts, lib/reminders.ts). Run: node app/later-test.mjs
// Points KOJI_HOME at a throwaway instance and records pushes instead of sending them.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'later-test-'));
process.env.KOJI_HOME = tmp;
for (const d of ['inbox', 'state']) fs.mkdirSync(path.join(tmp, d), { recursive: true });
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/reminders'; export * from './src/lib/inbox'; export { nextRemind } from './src/lib/repeat'; export { scanCandidates } from './src/lib/scan'; export { getControl } from './src/lib/control';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  plugins: [{ name: 'fake-push', setup(b) {
    b.onResolve({ filter: /^\.\/push$/ }, () => ({ path: 'push', namespace: 'fake' }));
    b.onLoad({ filter: /.*/, namespace: 'fake' }, () => ({ contents: 'export async function notify(title, body, url, item, opts) { globalThis.pushes.push({ title, body, url, item, ...opts }); return 1; }' }));
  } }],
});
const k = await import(pathToFileURL(out).href);

const HOUR = 3600_000, DAY = 24 * HOUR;
const pad = (n) => String(n).padStart(2, '0');
const local = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const file = (slug) => path.join(tmp, 'inbox', `${slug}.md`);
const write = (slug, fm = {}, last = '- 2026-01-01 (koji): filed.') => fs.writeFileSync(file(slug),
  `---\n${Object.entries({ title: `"${slug}"`, created: '2026-01-01', for: 'user', status: 'open', ...fm }).map(([a, b]) => `${a}: ${/:/.test(b) && a !== 'title' ? `"${b}"` : b}`).join('\n')}\n---\n\nBody of ${slug}.\n\n## Updates\n${last}\n`);
const count = () => fs.readdirSync(path.join(tmp, 'inbox')).length;
const past = () => local(Date.now() - 2 * HOUR), ahead = () => local(Date.now() + 2 * DAY);
const tick = async (now) => { k.sweepRepeats(now); k.startRounds(now); const p = k.wakeLater(now); await k.sendDueReminders(); await k.sendWakePush(now); return p; };
const quiet = (start, end) => {
  const c = k.getControl();
  fs.writeFileSync(path.join(tmp, 'state', 'control.json'), JSON.stringify({ ...c, heartbeat: { ...c.heartbeat, quietStart: start, quietEnd: end } }));
};

beforeEach(() => {
  globalThis.pushes = [];
  for (const d of ['inbox', 'state']) for (const f of fs.readdirSync(path.join(tmp, d))) fs.unlinkSync(path.join(tmp, d, f));
  quiet('00:00', '00:00'); // never quiet
});

test('a parked item comes back at its time with one push, and its old reminder stays silent', async () => {
  write('permit', { status: 'later', until: past(), remind: '2026-01-02T12:00' });
  await tick(); await tick();
  assert.equal(k.getItem('permit').status, 'open');
  assert.equal(k.getItem('permit').extra.until, undefined);
  assert.equal(k.getItem('permit').extra.remind, '2026-01-02T12:00');
  assert.deepEqual(pushes.map((p) => [p.title, p.item]), [['permit', 'permit']]);
  assert.deepEqual(k.scanCandidates({}), []); // coming back doesn't start a model run
});

test('not before its time', async () => {
  write('wait', { status: 'later', until: ahead(), remind: past() });
  assert.deepEqual(await tick(), []);
  assert.equal(k.getItem('wait').status, 'later');
  assert.equal(pushes.length, 0);
});

test('several share one push; Koji tasks come back without one', async () => {
  for (const s of ['a', 'b', 'c']) write(s, { status: 'later', until: past() });
  write('d', { status: 'later', until: past(), for: 'koji' });
  await tick(); await tick();
  assert.deepEqual(pushes.map((p) => [p.title, p.url, p.item]), [['3 items are back from Later', '/chat', undefined]]);
  assert.equal(k.getItem('d').status, 'open');
});

test('quiet hours hold the push, not the item; parked again by then = no push', async () => {
  quiet('00:00', '23:59');
  write('a', { status: 'later', until: past() });
  write('b', { status: 'later', until: past() });
  await tick();
  assert.equal(k.getItem('a').status, 'open');
  assert.equal(pushes.length, 0);
  k.changeItem('b', { status: 'later', until: ahead() });
  quiet('00:00', '00:00');
  await tick(); await tick();
  assert.deepEqual(pushes.map((p) => p.item), ['a']);
});

test('no return date, or a broken one, gets 30 days at 9:00; a date alone means 9:00', async () => {
  write('none', { status: 'later' });
  write('bad', { status: 'later', until: 'someday' });
  const paths = await tick();
  assert.equal(paths.length, 2);
  for (const s of ['none', 'bad']) assert.equal(k.getItem(s).extra.until, k.morningIn(30));
  assert.deepEqual(await tick(), []); // written once
  assert.equal(local(k.untilTime('2027-01-01')), '2027-01-01T09:00');
});

test('Later in the app: a date, no date, a new date, and reopening', () => {
  write('x');
  k.changeItem('x', { status: 'later' });
  assert.equal(k.getItem('x').extra.until, k.morningIn(30));
  const at = ahead();
  k.changeItem('x', { status: 'later', until: at });
  assert.equal(k.getItem('x').extra.until, at);
  assert.equal(k.changeItem('x', { status: 'later' }).path, null); // already parked: keeps its date
  k.changeItem('x', { status: 'open' });
  assert.equal(k.getItem('x').extra.until, undefined);
  assert.match(k.untilProblem(past()), /passed/);
  assert.match(k.untilProblem('soon'), /not valid/);
});

test('Done on a repeat moves the same file on, starts no scan, and a second Done changes nothing', () => {
  const was = past();
  write('log', { remind: was, repeat: 'week' });
  const res = k.changeItem('log', { status: 'done', update: 'did it' });
  const next = local(new Date(was).setDate(new Date(was).getDate() + 7));
  assert.equal(res.next, next);
  assert.equal(count(), 1);
  assert.equal(k.getItem('log').status, 'open');
  assert.equal(k.getItem('log').extra.remind, next);
  assert.deepEqual(k.scanCandidates({}), []);
  assert.equal(k.changeItem('log', { status: 'done' }).path, null);
  assert.equal(k.getItem('log').extra.remind, next);
});

test('done early skips to the round after', () => {
  const at = ahead();
  write('early', { remind: at, repeat: 'day' });
  assert.equal(k.changeItem('early', { status: 'done' }).next, local(new Date(at).setDate(new Date(at).getDate() + 1)));
});

test('a hand edit to done rolls on too; delete and old-style items are left alone', async () => {
  write('hand', { status: 'done', remind: past(), repeat: 'week' });
  write('gone', { status: 'done', remind: past(), repeat: 'week', delete: 'yes' });
  write('old', { status: 'done', remind: past(), repeat: 'week', next: 'old-2' });
  assert.deepEqual(k.sweepRepeats(), ['inbox/hand.md']);
  assert.equal(k.getItem('hand').status, 'open');
  assert.equal(k.getItem('old').status, 'done');
  assert.deepEqual(k.sweepRepeats(), []);
});

test('a scheduled Koji task marked done after its run keeps the next time, not the one after', () => {
  write('run', { for: 'koji', remind: past(), repeat: 'week' });
  k.scheduledStarted(k.getItem('run'));
  const next = k.getItem('run').extra.remind;
  assert.ok(new Date(next).getTime() > Date.now());
  fs.writeFileSync(file('run'), fs.readFileSync(file('run'), 'utf8').replace('status: open', 'status: done'));
  k.sweepRepeats();
  assert.equal(k.getItem('run').status, 'open');
  assert.equal(k.getItem('run').extra.remind, next);
});

test('answering a repeat hands over one round: no lost repeat, no second run, back to the user after', async () => {
  write('log', { remind: past(), repeat: 'week', choices: 'Done, logged it' });
  k.changeItem('log', { update: 'picked Done, logged it.', for: 'koji' });
  let i = k.getItem('log');
  assert.equal(i.for, 'koji');
  assert.ok(new Date(i.extra.remind).getTime() > Date.now());
  assert.deepEqual(k.dueScheduled(), []);
  assert.deepEqual(k.scanCandidates({}).map((x) => x.slug), ['log']); // the answer is still picked up
  const next = i.extra.remind;
  fs.writeFileSync(file('log'), fs.readFileSync(file('log'), 'utf8').replace('status: open', 'status: done'));
  k.sweepRepeats();
  i = k.getItem('log');
  assert.deepEqual([i.for, i.status, i.extra.remind, i.extra.owner], ['user', 'open', next, undefined]);
});

test('a round Koji never closed goes back to the user when the next one starts, with its push', async () => {
  write('log', { for: 'koji', owner: 'user', remind: past(), repeat: 'week' });
  await tick();
  assert.equal(k.getItem('log').for, 'user');
  assert.deepEqual(k.dueScheduled(), []);
  assert.deepEqual(pushes.map((p) => p.item), ['log']);
});

test('handing a repeat over before its time makes it a scheduled task for good', () => {
  const at = ahead();
  write('move', { remind: at, repeat: 'week' });
  k.changeItem('move', { for: 'koji' });
  assert.deepEqual([k.getItem('move').extra.remind, k.getItem('move').extra.owner], [at, undefined]);
});

test('a snoozed repeat goes back to its usual day', async () => {
  const was = local(Date.now() - 2 * DAY);
  write('log', { remind: was, repeat: 'week', status: 'later', until: past() });
  await tick();
  assert.equal(pushes.length, 1);
  assert.equal(k.changeItem('log', { status: 'done' }).next, local(new Date(was).setDate(new Date(was).getDate() + 7)));
});

test('monthly on the 31st: short months are cut, long ones go back to the 31st', () => {
  const at = (s) => new Date(s).getTime();
  write('rent', { remind: '2027-01-31T09:00', repeat: 'month' });
  const seen = [];
  for (const now of ['2027-01-31T10:00', '2027-02-28T10:00', '2027-03-31T10:00', '2027-04-30T10:00']) seen.push(k.changeItem('rent', { status: 'done' }, at(now)).next.slice(0, 10));
  assert.deepEqual(seen, ['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  k.setSchedule('rent', { remind: '2027-06-05T09:00', repeat: 'month' });
  assert.equal(k.changeItem('rent', { status: 'done' }, at('2027-06-05T10:00')).next, '2027-07-05T09:00');
});

test('Stop repeating: done between rounds, a one-time item when a round is waiting', () => {
  write('between', { remind: ahead(), repeat: 'week' });
  write('waiting', { remind: past(), repeat: 'week' });
  write('withkoji', { for: 'koji', owner: 'user', remind: ahead(), repeat: 'week' });
  for (const s of ['between', 'waiting', 'withkoji']) k.stopRepeat(s);
  assert.deepEqual(['between', 'waiting', 'withkoji'].map((s) => k.getItem(s).status), ['done', 'open', 'open']);
  assert.equal(k.getItem('withkoji').extra.remind, undefined);
  assert.deepEqual(k.sweepRepeats(), []); // nothing brings it back
  k.changeItem('waiting', { status: 'done' });
  assert.equal(k.getItem('waiting').status, 'done');
});
