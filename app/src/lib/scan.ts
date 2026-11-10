import { named } from './identity';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { INBOX_DIR, STATE_DIR, readJson, writeJson } from './paths';
import { listInbox } from './inbox';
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

export interface ScanItem {
  slug: string;
  title: string;
  reason: string;
}

/** Items Koji should look at: new for Koji, a fresh update from the user, or a changed item of Koji's.
 *  Project tasks that are held (project not active, or waiting on another task) only count on a user update. */
export function scanCandidates(seen: Record<string, string>): ScanItem[] {
  const now = inboxHashes();
  const out: ScanItem[] = [];
  const all = listInbox();
  const projects = listProjects();
  for (const item of all) {
    if (item.status !== 'open' || now[item.slug] === seen[item.slug]) continue;
    const lastByUser = /\(user\)/.test(item.updates[item.updates.length - 1] ?? '');
    if (!lastByUser && holdReason(item, all, projects)) continue;
    const reason = !seen[item.slug] && item.for === 'koji'
      ? named('new item for Koji')
      : lastByUser
        ? 'new update from the user'
        : item.for === 'koji'
          ? named('changed (assigned to Koji)')
          : null;
    if (reason) out.push({ slug: item.slug, title: item.title, reason });
  }
  return out;
}
