import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, ensureDir } from './paths';

// How far along a background job is. Each chat has one log file, handed to its replies as KOJI_PROGRESS. A job writes
// its output there, and the chat's "Still running" row shows the newest line. Reading it costs no model call.

const DIR = path.join(STATE_DIR, 'progress');
const KEEP_MS = 7 * 86400_000;

/** The chat's log, with forward slashes so any shell can use it. */
export function progressFile(chatId: string): string {
  ensureDir(DIR);
  return path.join(DIR, `${chatId}.log`).replaceAll('\\', '/');
}

/** The newest line in the chat's log, or null if nothing was written since `since` (an older job's log). */
export function lastProgress(chatId: string, since: string): string | null {
  let fd: number | undefined;
  try {
    fd = fs.openSync(path.join(DIR, `${chatId}.log`), 'r');
    const { size, mtimeMs } = fs.fstatSync(fd);
    if (mtimeMs < new Date(since).getTime()) return null;
    const tail = Buffer.alloc(Math.min(size, 4096));
    fs.readSync(fd, tail, 0, tail.length, size - tail.length);
    // Progress bars redraw one line with \r, and color it
    const lines = tail.toString('utf8').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
    return lines.at(-1)?.slice(0, 160) ?? null;
  } catch { return null; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

/** Remove logs nobody has written to for a week. */
export function cleanProgress() {
  let names: string[] = [];
  try { names = fs.readdirSync(DIR); } catch { return; }
  for (const n of names) {
    const f = path.join(DIR, n);
    try { if (Date.now() - fs.statSync(f).mtimeMs > KEEP_MS) fs.unlinkSync(f); } catch { /* in use, or gone */ }
  }
}
