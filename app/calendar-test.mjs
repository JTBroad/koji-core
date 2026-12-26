// Tests for the calendar's rules (lib/calendar.ts): what lands on which day. Run: node app/calendar-test.mjs. Touches no files of yours.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

process.env.TZ = 'America/New_York'; // clock changes are part of the test
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'calendar-test-')), out = path.join(tmp, 'bundle.mjs');
await build({ stdin: { contents: "export * from './src/lib/calendar'; export * from './src/lib/repeat';", resolveDir: here, loader: 'ts' }, bundle: true, format: 'esm', outfile: out, logLevel: 'error' });
const k = await import(pathToFileURL(out).href);
let failed = 0;
afterEach((t) => { if (!t.passed) { failed = 1; console.error(t.error?.cause ?? t.error); } });
after(() => { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); process.exitCode = failed; });

const NOW = new Date(2026, 11, 22, 20, 0).getTime(); // a Tuesday, 8pm
const t = (slug, o = {}) => ({ slug, title: slug, created: '2026-12-01', for: 'user', status: 'open', at: '', project: '', run: null, hold: null, idle: false, ...o });
/** "2027-01-03 18:00 koji" for every event in a month's page */
const show = (tasks, y, m, now = NOW) => {
  const c = k.monthDays(y, m), to = new Date(c.at(-1)); to.setDate(to.getDate() + 1);
  return [...k.daysOf([tasks].flat(), c[0].getTime(), to.getTime(), now)].flatMap(([d, ev]) => ev.map((e) => `${d} ${new Date(e.at).toTimeString().slice(0, 5)} ${e.kind}`)).sort();
};
const days = (...a) => show(...a).map((x) => x.slice(5, 10));

test('one-time tasks: only what is still ahead', () => {
  assert.deepEqual(show(t('a', { remind: '2026-12-23T10:00' }), 2026, 11), ['2026-12-23 10:00 user']);
  assert.deepEqual(show(t('a', { remind: '2026-12-22T10:00' }), 2026, 11), []); // passed: it's in Needs you
  assert.deepEqual(show(t('a', { remind: '2026-12-22T21:00', for: 'koji' }), 2026, 11), ['2026-12-22 21:00 koji']);
  assert.deepEqual(show(t('a', { remind: '2026-12-23T10:00', status: 'done', due: '2026-12-31' }), 2026, 11), []);
  assert.deepEqual(show([t('a'), t('b', { remind: 'soon', due: 'x' })], 2026, 11), []);
});

test('repeats show on every day ahead', () => {
  const w = t('w', { for: 'koji', remind: '2026-12-27T18:00', repeat: 'week' });
  assert.deepEqual(days(w, 2026, 11), ['12-27']);
  assert.deepEqual(days(w, 2027, 0), ['12-27', '01-03', '01-10', '01-17', '01-24', '01-31']);
  assert.equal(show(w, 2027, 5)[0], '2027-05-30 18:00 koji'); // still 6pm after the clocks change
  // A round nobody finished: the ones after today still come
  assert.deepEqual(days(t('l', { remind: '2026-12-06T19:30', repeat: 'week' }), 2026, 11), ['12-27']);
  assert.deepEqual(days(t('m', { remind: '2027-01-31T09:00', repeat: 'month' }), 2027, 1), ['01-31', '02-28']);
  assert.deepEqual(days(t('m', { remind: '2027-02-28T09:00', repeat: 'month', monthday: '31' }), 2027, 2), ['02-28', '03-31']);
  assert.equal(days(t('d', { remind: '2026-12-01T09:00', repeat: 'day' }), 2027, 0).length, 42);
  assert.deepEqual(days(t('b', { remind: '2026-12-27T09:00', repeat: 'fortnight' }), 2027, 0), ['12-27']); // unusable repeat: once
});

test('hourly and every minute: one line a day', () => {
  const h = show(t('h', { for: 'koji', remind: '2026-12-22T09:30', repeat: 'hour' }), 2026, 11);
  assert.deepEqual(h.slice(0, 2), ['2026-12-22 20:30 koji', '2026-12-23 00:30 koji']);
  assert.equal(h.length, 12); // Dec 22 to Jan 2
  for (const m of [2, 10]) assert.equal(show(t('x', { remind: '2026-12-22T09:30', repeat: 'min' }), 2027, m).length, k.monthDays(2027, m).length); // months with a clock change
});

test('parked: the day it comes back, then its usual rounds', () => {
  const p = { status: 'later', until: '2027-01-01T09:00' };
  assert.deepEqual(show(t('a', { ...p, remind: '2026-11-03T12:00' }), 2027, 0), ['2027-01-01 09:00 user']);
  assert.deepEqual(days(t('a', { ...p, for: 'koji', remind: '2026-11-03T09:00', repeat: 'week' }), 2027, 0), ['01-01', '01-05', '01-12', '01-19', '01-26', '02-02']);
  assert.deepEqual(show(t('g', { status: 'later', until: '2027-02-12T18:00', remind: '2027-02-12T18:00' }), 2027, 1), ['2027-02-12 18:00 user']); // once, not twice
  assert.deepEqual(show(t('n', { status: 'later' }), 2026, 11), []);
});

test('a round Koji has: the next one is the owner’s again', () => {
  assert.deepEqual(show(t('o', { for: 'koji', owner: 'user', remind: '2026-12-27T19:30', repeat: 'week' }), 2026, 11), ['2026-12-27 19:30 user']);
});

test('deadlines: from today on, on top of the day', () => {
  const due = t('z', { due: '2026-12-31', remind: '2026-12-16T18:00' });
  assert.deepEqual(show(due, 2026, 11), ['2026-12-31 09:00 due']);
  assert.deepEqual(show(t('z', { due: '2026-12-22' }), 2026, 11), ['2026-12-22 09:00 due']); // due today, though 9am passed
  assert.deepEqual(show(t('z', { due: '2026-12-21' }), 2026, 11), []); // late: Needs you says so
  const all = k.daysOf([t('a', { remind: '2026-12-31T08:00' }), due], NOW, NOW + 20 * 86_400_000, NOW).get('2026-12-31');
  assert.deepEqual(all.map((e) => e.t.slug), ['z', 'a']);
});

test('month pages are whole weeks, and links pick a month or a day', () => {
  for (let m = 0; m < 24; m++) {
    const c = k.monthDays(2026, m), first = new Date(2026, m, 1), last = new Date(2026, m + 1, 0);
    assert.equal(c.length % 7, 0); assert.equal(c[0].getDay(), 0);
    assert.ok(c[6] >= first && c.at(-7) <= last); // no empty week at either end
    assert.equal(new Set(c.map((d) => d.toDateString())).size, c.length);
  }
  const at = (v) => { const r = k.calAt(v, NOW); return [r.month.getFullYear(), r.month.getMonth() + 1, r.day]; };
  assert.deepEqual(at('2027-01'), [2027, 1, null]);
  assert.deepEqual(at('2027-01-15'), [2027, 1, '2027-01-15']);
  assert.deepEqual(at('2026-12-05'), [2026, 12, null]);
  for (const v of ['', '1', '2026-11', '2027-13', '2027-02-31', '../x']) assert.deepEqual(at(v), [2026, 12, null]);
});
