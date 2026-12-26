// Test that a scheduled task stopped by a plan limit runs again (reminders.ts). Run: node app/scheduled-retry-test.mjs
// Points KOJI_HOME at a throwaway instance, so the real inbox and state are never touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scheduled-retry-test-'));
process.env.KOJI_HOME = tmp;
fs.mkdirSync(path.join(tmp, 'inbox'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'state'), { recursive: true });
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/reminders'; export { getItem } from './src/lib/inbox';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
const { dueScheduled, scheduledFor, scheduledStarted, retryScheduled, getItem } = await import(pathToFileURL(out).href);

const HOUR = 3600_000;
const pad = (n) => String(n).padStart(2, '0');
const local = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const missed = local(Date.now() - HOUR);
const write = (slug, { remind = missed, repeat, status = 'open' } = {}) => fs.writeFileSync(path.join(tmp, 'inbox', `${slug}.md`),
  `---\ntitle: "${slug}"\nfor: koji\nstatus: ${status}\ncreated: 2026-01-01\nremind: "${remind}"\n${repeat ? `repeat: ${repeat}\n` : ''}---\n\nBody.\n`);
const due = (now) => dueScheduled(now).map((i) => i.slug);
const clear = () => { for (const f of fs.readdirSync(path.join(tmp, 'inbox'))) fs.unlinkSync(path.join(tmp, 'inbox', f)); };

for (const repeat of ['week', undefined]) test(`limited run retries once after the reset (repeat: ${repeat ?? 'none'})`, () => {
  clear();
  const slug = `task-${repeat ?? 'once'}`;
  write(slug, { repeat });
  assert.deepEqual(due(), [slug]);
  scheduledStarted(getItem(slug));
  assert.deepEqual(due(), []);
  const next = getItem(slug).extra.remind;

  const reset = Date.now() + HOUR;
  retryScheduled(slug, missed, new Date(reset).toISOString());
  assert.deepEqual(due(), []); // not before the reset
  const later = reset + 2 * 60_000;
  assert.deepEqual(due(later), [slug]);
  assert.equal(scheduledFor(getItem(slug)), missed);
  scheduledStarted(getItem(slug), later);
  assert.deepEqual(due(later), []);
  assert.equal(getItem(slug).extra.remind, next); // the retry doesn't skip a period
});

test('parking the item or changing its time cancels the retry', () => {
  clear();
  write('parked', { repeat: 'week' });
  scheduledStarted(getItem('parked'));
  retryScheduled('parked', missed, null);
  const later = Date.now() + 7 * HOUR;
  assert.deepEqual(due(later), ['parked']); // unknown reset: 6 hours
  const next = getItem('parked').extra.remind;
  write('parked', { repeat: 'week', remind: next, status: 'later' });
  assert.deepEqual(due(later), []);
  write('parked', { repeat: 'week', remind: local(Date.now() + 48 * HOUR) });
  assert.deepEqual(due(later), []);
});
