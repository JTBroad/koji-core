import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KOJI_HOME } from './paths';
import { lastCommitTime } from './git';

function newestMtime(dirs: string[], match: (name: string) => boolean): number | null {
  let best = 0;
  for (const dir of dirs) {
    let entries: string[] = [];
    try { entries = fs.readdirSync(dir).filter(match); } catch { continue; }
    for (const e of entries) {
      const p = path.join(dir, e);
      try {
        const st = fs.statSync(p);
        if (st.isDirectory()) {
          for (const f of fs.readdirSync(p)) best = Math.max(best, fs.statSync(path.join(p, f)).mtimeMs);
        } else best = Math.max(best, st.mtimeMs);
      } catch { /* ignore */ }
    }
  }
  return best || null;
}

/** When the user was last active: their app edits or a harness conversation in this repo. */
export function lastUserActivity(): number | null {
  const repo = path.basename(KOJI_HOME);
  const times = [
    lastCommitTime('inbox:.*via app')?.getTime() ?? null,
    newestMtime([path.join(os.homedir(), '.claude', 'projects')], (n) => n.endsWith(repo)),
    newestMtime([path.join(os.homedir(), '.pi', 'agent', 'sessions')], (n) => n.includes(repo)),
  ].filter(Boolean) as number[];
  return times.length ? Math.max(...times) : null;
}
