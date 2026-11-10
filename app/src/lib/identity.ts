import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';
// @ts-ignore: plain .mjs shared with new-instance.mjs and sync-engine
import { renameText, renameAgentsMd } from '../../engine.mjs';

// The agent's name lives in one place: the heading of brain/soul.md ("# <name> — Soul").
// The app's code keeps saying "Koji" (the engine's name) and swaps in the real name when it shows or sends text
// (`named`, and AGENT in the browser). Onboarding renames the agent's own text files once (`applyIdentity`).

const SOUL = path.join(KOJI_HOME, 'brain', 'soul.md');
const AGENTS = path.join(KOJI_HOME, 'AGENTS.md');

/** The agent's own text: identity, docs, and skills. Memory, inbox, and goals are its history, so they stay as written. */
function textFiles(): string[] {
  const walk = (dir: string): string[] => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.(md|html)$/.test(e.name) ? [path.join(dir, e.name)] : []);
  return [AGENTS, path.join(KOJI_HOME, 'APP.md'), path.join(KOJI_HOME, 'README.md'), ...walk(path.join(KOJI_HOME, 'brain')), ...walk(path.join(KOJI_HOME, '.claude', 'skills'))]
    .filter((f) => fs.existsSync(f));
}

export function agentName(): string {
  try {
    return fs.readFileSync(SOUL, 'utf8').match(/^#\s+(.+?)\s+—\s+Soul\s*$/m)?.[1].trim() || 'Koji';
  } catch {
    return 'Koji';
  }
}

/** Text the app shows or sends to the agent: "Koji" becomes this instance's name. */
export const named = (s: string) => {
  const n = agentName();
  return n === 'Koji' ? s : s.replace(/\bKoji\b/g, n);
};

export const validName = (s: string) => /^[\p{L}\p{N}][\p{L}\p{N} '-]{0,29}$/u.test(s);

/**
 * Onboarding: rename the agent in its identity files and add the user's tweaks to its soul.
 * Returns the files it changed (relative to the instance), so the caller can commit them.
 */
export function applyIdentity(name: string, tweaks: string): string[] {
  const changed: string[] = [];
  // Work in LF and write back in the file's own line endings (Windows checkouts may be CRLF).
  const read = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const write = (file: string, text: string) => {
    const crlf = fs.readFileSync(file, 'utf8').includes('\r\n');
    fs.writeFileSync(file, crlf ? text.replace(/\n/g, '\r\n') : text);
    const rel = path.relative(KOJI_HOME, file).replace(/\\/g, '/');
    if (!changed.includes(rel)) changed.push(rel);
  };
  const old = agentName();
  if (name !== old) {
    for (const f of textFiles()) {
      let s = read(f);
      // Whole word, same case; AGENTS.md also gets the name note (see app/engine.mjs).
      s = f === AGENTS ? renameAgentsMd(s, old, name) : renameText(s, old, name);
      if (s !== read(f)) write(f, s);
    }
  }
  const t = tweaks.trim().replace(/\r\n/g, '\n');
  if (t && fs.existsSync(SOUL)) {
    // Replaces an earlier "This Instance" section rather than stacking a second one.
    const soul = read(SOUL).replace(/\s*## This Instance\n[\s\S]*$/, '').replace(/\s*$/, '');
    const date = new Date().toISOString().slice(0, 10);
    write(SOUL, `${soul}\n\n## This Instance\n\nSet by the user at onboarding (${date}). Where this differs from the rest of the soul, this wins.\n\n${t}\n`);
  }
  return changed;
}
