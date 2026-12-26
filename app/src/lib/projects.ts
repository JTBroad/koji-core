import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';
import { frontmatter } from './frontmatter';
import type { InboxItem } from './inbox';

// projects/<name>/project.md: frontmatter (name, status, path) plus a goal. The tasks are inbox
// items with `project: <name>`, ordered by `after: <slug>, <slug>` (see .claude/skills/projects).

export const STATUSES = ['planning', 'active', 'paused', 'done'] as const;
export type ProjectStatus = (typeof STATUSES)[number];

export interface Project {
  name: string;
  status: ProjectStatus;
  path: string;
  goal: string; // markdown body
}

const DIR = path.join(KOJI_HOME, 'projects');
const file = (name: string) => path.join(DIR, name, 'project.md');

export function listProjects(): Project[] {
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(DIR);
  } catch {
    return [];
  }
  const out: Project[] = [];
  for (const d of dirs) {
    let text: string;
    try {
      text = fs.readFileSync(file(d), 'utf8');
    } catch {
      continue;
    }
    const { fm, body } = frontmatter(text, (v) => v.replace(/\s+#.*$/, '').trim());
    const status = fm.status as ProjectStatus;
    out.push({
      name: d,
      status: STATUSES.includes(status) ? status : 'planning',
      path: fm.path ?? '',
      goal: body.trim(),
    });
  }
  return out;
}

/** projects/<name>/brief.md: the main thread's short current state. Only known project names, so no path tricks. */
export function briefOf(name: string): { text: string; updated: string } | null {
  if (!listProjects().some((p) => p.name === name)) return null;
  const f = path.join(DIR, name, 'brief.md');
  try {
    return { text: fs.readFileSync(f, 'utf8'), updated: fs.statSync(f).mtime.toISOString() };
  } catch {
    return null;
  }
}

/** When each project's brief last changed ('' if none), so an open Brief panel can refresh itself. */
export function briefStamp(name: string): string {
  try {
    return fs.statSync(path.join(DIR, name, 'brief.md')).mtime.toISOString();
  } catch {
    return '';
  }
}

/** Rewrite the `status:` line, keeping the rest of the file. Returns the repo-relative path. */
export function setProjectStatus(name: string, status: ProjectStatus): string | null {
  if (!/^[a-z0-9-]+$/.test(name) || !STATUSES.includes(status)) return null;
  let text: string;
  try {
    text = fs.readFileSync(file(name), 'utf8');
  } catch {
    return null;
  }
  fs.writeFileSync(file(name), text.replace(/^status:[^\r\n]*/m, `status: ${status}     # planning | active | paused | done`));
  return `projects/${name}/project.md`;
}

/** Slugs this item waits on that are still open. A missing slug counts as done. */
export function blockedBy(item: InboxItem, items: InboxItem[]): string[] {
  const after = (item.extra?.after ?? '').split(/[,\s]+/).filter(Boolean);
  return after.filter((s) => items.some((i) => i.slug === s && i.status !== 'done'));
}

/** A project's next task: its oldest open item that isn't blocked. */
export function nextTask(name: string, items: InboxItem[]): InboxItem | undefined {
  return items
    .filter((i) => i.extra?.project === name && i.status === 'open' && i.from !== 'thread' && !blockedBy(i, items).length)
    .sort((a, b) => a.created.localeCompare(b.created) || a.slug.localeCompare(b.slug))[0];
}

/** Why Koji shouldn't act on an item on its own right now, or null if it may. */
export function holdReason(item: InboxItem, items: InboxItem[], projects = listProjects()): string | null {
  // A task for Koji with a future remind: is scheduled; the clock starts it at that time (lib/reminders.ts).
  const at = item.for === 'koji' ? item.extra?.remind : undefined;
  if (at && new Date(at).getTime() > Date.now()) return `scheduled for ${at.replace('T', ' ')}`;
  const name = item.extra?.project;
  if (!name) return null;
  const p = projects.find((x) => x.name === name);
  if (p && p.status !== 'active') return `project ${name} is ${p.status}`;
  const b = blockedBy(item, items);
  return b.length ? `waits on ${b.join(', ')}` : null;
}
