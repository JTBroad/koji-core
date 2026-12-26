// Tests for the plan usage readings on Status (lib/usage.ts): Antigravity's and Grok's. Run: node app/usage-test.mjs
// Points KOJI_HOME at a throwaway instance and runs a fake CLI, so no login is used.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-test-'));
process.env.KOJI_HOME = tmp;
fs.mkdirSync(path.join(tmp, 'state'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

// Stands in for both CLIs. mode.txt says how it behaves; calls.txt counts starts.
const fake = path.join(tmp, 'fake.mjs');
fs.writeFileSync(fake, `
import fs from 'node:fs';
const dir = ${JSON.stringify(tmp)};
const [cmd, ...args] = process.argv.slice(2);
fs.appendFileSync(dir + '/calls.txt', cmd + ' ' + args.join(' ') + '\\n');
const mode = fs.readFileSync(dir + '/mode.txt', 'utf8');
if (mode === 'crash') process.exit(1);
if (cmd === 'agy') console.log(JSON.stringify({ status: 'SUCCESS', command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: 'weekly', remaining_fraction: 0.25, reset_time: '2027-01-01T00:00:00Z' }] }] } } }));
else {
  let buf = '';
  process.stdin.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\\n')) >= 0; buf = buf.slice(i + 1)) {
      const m = JSON.parse(buf.slice(0, i));
      if (m.method === 'initialize') { console.log('not json'); console.log(JSON.stringify({ id: 1, result: {} })); console.log(JSON.stringify({ method: '_x.ai/noise', params: {} })); }
      else if (mode === 'old') console.log(JSON.stringify({ id: m.id, error: { code: -32601, message: 'Method not found' } }));
      else if (m.method === '_x.ai/billing') console.log(JSON.stringify({ id: m.id, result: { config: { creditUsagePercent: 12.5, currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: '2027-01-02T00:00:00+00:00' } }, subscription_tier: 'SuperGrok' } }));
    }
  });
}
`);
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/usage';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  plugins: [{ name: 'fake-cli', setup(b) {
    b.onResolve({ filter: /^(cross-spawn|\.\/harnesses)$/ }, (a) => ({ path: a.path, namespace: 'fake' }));
    b.onLoad({ filter: /.*/, namespace: 'fake' }, (a) => ({ contents: a.path === 'cross-spawn'
      ? `import cp from 'node:child_process'; export const spawn = (cmd, args, o) => cp.spawn(process.execPath, [${JSON.stringify(fake)}, cmd, ...args], o);`
      : "export const ADAPTERS = { agy: { cmd: 'agy' }, grok: { cmd: 'grok' } };" }));
  } }],
});
const load = (n) => import(`${pathToFileURL(out).href}?${n}`); // a fresh copy each time: it remembers its last try
let n = 0, k;
const mode = (m) => fs.writeFileSync(path.join(tmp, 'mode.txt'), m);
const calls = () => fs.existsSync(path.join(tmp, 'calls.txt')) ? fs.readFileSync(path.join(tmp, 'calls.txt'), 'utf8').trim().split('\n') : [];
beforeEach(async () => {
  mode('ok');
  for (const f of ['calls.txt', 'state/usage.json']) fs.rmSync(path.join(tmp, f), { force: true });
  k = await load(n++);
});

test('both readings are saved, and a fresh one is not read again', async () => {
  await k.refreshUsage(['agy', 'grok']);
  const u = k.loadUsage();
  assert.deepEqual(u.agy.windows, [{ label: 'Week', usedPct: 75, resetsAt: '2027-01-01T00:00:00Z' }]);
  assert.deepEqual(u.grok.windows, [{ label: 'Week', usedPct: 12.5, resetsAt: '2027-01-02T00:00:00.000Z' }]);
  assert.match(u.grok.source, /SuperGrok/);
  await k.refreshUsage(['agy', 'grok']);
  assert.equal(calls().length, 2);
  await k.refreshUsage(['agy'], true); // after a run: read now
  assert.equal(calls().length, 3);
});

test('it says which ones are being read, until they are done', async () => {
  const done = k.refreshUsage(['agy', 'grok']);
  assert.deepEqual(k.readingNow(), ['agy', 'grok']);
  await done;
  assert.deepEqual(k.readingNow(), []);
  mode('crash');
  await k.refreshUsage(['agy'], true);
  assert.deepEqual(k.readingNow(), []); // a failed one ends too, so the page stops looking
});

test('only the harnesses asked for are read', async () => {
  await k.refreshUsage(['claude', 'pi', 'grok']);
  assert.deepEqual(Object.keys(k.loadUsage()), ['grok']);
});

test('a source that fails is not retried on every page refresh, and the old reading stays', async () => {
  k.saveUsage('agy', { at: '2026-01-01T00:00:00Z', source: 'old', windows: [] });
  mode('crash');
  await k.refreshUsage(['agy', 'grok']);
  await k.refreshUsage(['agy', 'grok']);
  assert.equal(calls().length, 2);
  assert.equal(k.loadUsage().agy.source, 'old');
  assert.equal(k.loadUsage().grok, undefined);
});

test('a grok without the billing call gives no reading and does not hang', async () => {
  mode('old');
  await k.refreshUsage(['grok']);
  assert.equal(k.loadUsage().grok, undefined);
});

test('grok leaves the percent out while the window is unused', () => {
  assert.equal(k.grokParse({ config: { currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end: '2027-01-02T00:00:00Z' } } }).windows[0].usedPct, 0);
  assert.equal(k.grokParse({ config: {} }), null);
  assert.equal(k.grokParse(undefined), null);
});

test('several Antigravity groups are told apart, and a week keeps the label the budget rule looks for', () => {
  const g = (name, f) => ({ name, buckets: [{ window: 'weekly', remaining_fraction: f, reset_time: null }] });
  const w = k.agyParse({ status: 'SUCCESS', command: { data: { groups: [g('Gemini Models', 0), g('Claude Models', 1)] } } }).windows;
  assert.deepEqual(w.map((x) => [x.label, x.usedPct]), [['Week (Gemini)', 100], ['Week (Claude)', 0]]);
  assert.equal(k.agyParse({ status: 'ERROR' }), null);
});
