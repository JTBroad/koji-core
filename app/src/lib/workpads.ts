import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';
import { listInbox } from './inbox';

// work/: workpads shared by a parent agent and its subagents (node app/ask.mjs --pad, see brain/router.md).
// They're scratch, so the app clears them: a pad named after an inbox item goes when the item is done,
// and any pad untouched for 14 days goes too. Free: file stats only.

const DIR = path.join(KOJI_HOME, 'work');
const MAX_AGE_MS = 14 * 24 * 3600_000;

export function cleanWorkpads(now = Date.now()): string[] {
  if (!fs.existsSync(DIR)) return [];
  const done = new Set(listInbox().filter((i) => i.status === 'done').map((i) => i.slug));
  const removed: string[] = [];
  for (const name of fs.readdirSync(DIR)) {
    if (!name.endsWith('.md')) continue;
    const file = path.join(DIR, name);
    const old = now - fs.statSync(file).mtimeMs > MAX_AGE_MS;
    if (old || done.has(name.slice(0, -3))) { fs.rmSync(file, { force: true }); removed.push(name); }
  }
  return removed;
}
