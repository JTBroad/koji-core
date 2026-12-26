import fs from 'node:fs';
import path from 'node:path';
import { INBOX_DIR } from './paths';
import { listInbox, isMark, type InboxItem } from './inbox';
import { listProjects, holdReason, blockedBy } from './projects';
import { nothingNew } from './heartbeat';
import { readRuns } from './runs';
import { groupTasks, type TaskRow } from './one-list';

/** Every task as the chat list needs it. `working`: items a run is on now. `queued`: items with a message waiting in their thread. */
export function taskRows(working: Set<string>, queued: Set<string>): TaskRow[] {
  const all = listInbox(), projects = listProjects(), runs = readRuns();
  return all.map((i) => {
    const x = i.extra ?? {}, open = i.status === 'open';
    let at = '';
    try { at = fs.statSync(path.join(INBOX_DIR, `${i.slug}.md`)).mtime.toISOString(); } catch { /* just deleted */ }
    const waits = blockedBy(i, all);
    // A paused project holds Koji's work, but a question to the user is still a question.
    const hold = !open ? null : i.for === 'user' ? (waits.length ? `waits on ${waits.join(', ')}` : null) : holdReason(i, all, projects);
    return {
      slug: i.slug, title: i.title, for: i.for, status: i.status, created: i.created, at, project: x.project ?? '', mark: isMark(i),
      remind: x.remind, until: x.until, due: x.due, repeat: x.repeat, monthday: x.monthday, owner: x.owner,
      run: working.has(i.slug) ? 'working' : queued.has(i.slug) ? 'queued' : null,
      hold, idle: open && i.for === 'koji' && !hold && nothingNew(i.slug, runs),
    };
  });
}

/** What waits on the user right now, in the chat list's own order, so every page shows the same number. */
export function needsYou(working = new Set<string>(), queued = new Set<string>(), now = Date.now()): InboxItem[] {
  const all = new Map(listInbox().map((i) => [i.slug, i]));
  return groupTasks(taskRows(working, queued), now).needs.flatMap((t) => all.get(t.slug) ?? []);
}

/** Tasks whose title, text or updates hold every word, for the list's search box. */
export function searchTasks(q: string): string[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return listInbox().filter((i) => {
    const hay = `${i.title}\n${i.body}\n${i.updates.join('\n')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  }).map((i) => i.slug);
}
