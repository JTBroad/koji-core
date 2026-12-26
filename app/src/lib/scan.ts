import { named } from './identity';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { INBOX_DIR, STATE_DIR, readJson, writeJson } from './paths';
import { listInbox, isMark, type InboxItem } from './inbox';
import { holdReason, listProjects } from './projects';

// The free half of the inbox scan: compare inbox files with what Koji saw last time.
// Only when something here needs Koji does the app start a model run.

interface ScanState {
  lastCheck: string | null;
  hashes: Record<string, string>; // slug -> content hash as of the last successful scan
}

const FILE = path.join(STATE_DIR, 'inbox-scan.json');

export const loadScanState = (): ScanState => readJson<ScanState>(FILE, { lastCheck: null, hashes: {} });
export const saveScanState = (s: ScanState) => writeJson(FILE, s);

export function inboxHashes(): Record<string, string> {
  const out: Record<string, string> = {};
  let files: string[] = [];
  try {
    files = fs.readdirSync(INBOX_DIR).filter((f) => f.endsWith('.md'));
  } catch {
    return out;
  }
  for (const f of files) {
    const text = fs.readFileSync(path.join(INBOX_DIR, f), 'utf8').replace(/\r\n/g, '\n');
    out[f.replace(/\.md$/, '')] = crypto.createHash('sha1').update(text).digest('hex');
  }
  return out;
}

/** The hash of one item's file now, or '' if it's gone. */
export const itemHash = (slug: string): string => inboxHashes()[slug] ?? '';

/** This version of the item needs no scan (its thread just handled it), or `false`: it does, even if a scan saw it before. */
export function setItemSeen(slug: string, seen: boolean) {
  const st = loadScanState();
  const h = seen ? itemHash(slug) : '';
  if (h) st.hashes[slug] = h; else delete st.hashes[slug];
  saveScanState(st);
}

// Lines that only record a clock or a park, not something said. An answer above them still waits.
const QUIET_LINE = /^\S+ \((?:koji|user)\): (?:back from Later\.|a new round starts\.|moved to Later, back [\d :-]+\.)$/;

/** The last thing said on the item came from the user, so it wants an answer. */
export function lastByUser(item: InboxItem): boolean {
  return /^\S+ \(user\)/.test([...item.updates].reverse().find((u) => !QUIET_LINE.test(u)) ?? '');
}

export interface ScanItem {
  slug: string;
  title: string;
  reason: string;
}

/** Items Koji should look at: new for Koji, a fresh update from the user, or a changed item of Koji's.
 *  Project tasks that are held (project not active, or waiting on another task) only count on a user update.
 *  `skip`: items with a message waiting in their thread; that turn will handle them. */
export function scanCandidates(seen: Record<string, string>, skip: Set<string> = new Set()): ScanItem[] {
  const now = inboxHashes();
  const out: ScanItem[] = [];
  const all = listInbox();
  const projects = listProjects();
  for (const item of all) {
    if (item.status !== 'open' || now[item.slug] === seen[item.slug] || skip.has(item.slug) || isMark(item)) continue;
    const byUser = lastByUser(item);
    if (!byUser && holdReason(item, all, projects)) continue;
    const reason = !seen[item.slug] && item.for === 'koji'
      ? named('new item for Koji')
      : byUser
        ? 'new update from the user'
        : item.for === 'koji'
          ? named('changed (assigned to Koji)')
          : null;
    if (reason) out.push({ slug: item.slug, title: item.title, reason });
  }
  return out;
}
