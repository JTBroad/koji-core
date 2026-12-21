// Skills the chat's "/" menu can call: one per .claude/skills/<name>/SKILL.md. A folder chat sees that folder's skills first, then Koji's.
import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';
import { lastChangeDates } from './git';

export type Skill = { name: string; description: string; file: string };
export type SkillInfo = { name: string; description: string; draft: boolean; hidden: boolean; changed: string; folder: string };

// Frontmatter keys, with folded (">" or "|") and indented values joined onto one line.
function meta(text: string): Record<string, string> {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const out: Record<string, string> = {};
  let key = '';
  for (const line of (m?.[1] ?? '').split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+):\s*(.*)$/);
    if (kv) { key = kv[1]; out[key] = /^[>|][+-]?$/.test(kv[2]) ? '' : kv[2].replace(/^(["'])(.*)\1$/, '$2'); }
    else if (key && /^\s+\S/.test(line)) out[key] = `${out[key]} ${line.trim()}`.trim();
  }
  return out;
}

function skillsIn(root: string): Skill[] {
  const dir = path.join(root, '.claude', 'skills');
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out: Skill[] = [];
  for (const n of names.sort()) {
    const file = path.join(dir, n, 'SKILL.md');
    let fm: Record<string, string>;
    try { fm = meta(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (fm['user-invocable'] === 'false') continue; // the skill's own way of staying off the menu
    const d = fm.description ?? '';
    out.push({ name: fm.name || n, description: d.split(/(?<=\.)\s/)[0].slice(0, 140), file });
  }
  return out;
}

/** Skills a person can call by name. `folder`: the chat's workspace folder, if it has one. */
export function listSkills(folder?: string | null): Skill[] {
  const seen = new Set<string>();
  return [...(folder ? skillsIn(folder) : []), ...skillsIn(KOJI_HOME)].filter((s) => !seen.has(s.name) && seen.add(s.name));
}

/** Every skill in Koji's own folder, for the Memory page: drafts and hidden ones too. */
export function listAllSkills(): SkillInfo[] {
  const dir = path.join(KOJI_HOME, '.claude', 'skills');
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const dates = lastChangeDates('.claude/skills');
  const out: SkillInfo[] = [];
  for (const n of names.sort()) {
    let fm: Record<string, string>;
    try { fm = meta(fs.readFileSync(path.join(dir, n, 'SKILL.md'), 'utf8')); } catch { continue; }
    const d = fm.description ?? '';
    out.push({
      name: fm.name || n,
      description: d.replace(/^DRAFT \(awaiting the user's review\)\s*/, '').split(/(?<=\.)\s/)[0].slice(0, 140),
      draft: d.startsWith('DRAFT'),
      hidden: fm['user-invocable'] === 'false',
      changed: dates.get(n) ?? '',
      folder: n,
    });
  }
  return out;
}

/** The instructions of skill `name` (frontmatter removed), from the chat's folder first, then Koji's. '' if not found. */
export function skillBody(name: string, folder?: string | null): string {
  const s = listSkills(folder).find((k) => k.name === name);
  if (!s) return '';
  return fs.readFileSync(s.file, 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
}

/**
 * "/inbox what's open" becomes a plain request to use that skill, so it works the same on every harness
 * (none of them needs its own slash-command support). Anything else is returned as it was.
 */
export function expandSlash(message: string, folder?: string | null): string {
  const m = message.match(/^\/([\w:-]+)(?:\s+([\s\S]*))?$/);
  const skill = m && listSkills(folder).find((s) => s.name === m[1]);
  if (!m || !skill) return message;
  const rest = (m[2] ?? '').trim();
  return `Use the \`${skill.name}\` skill (${skill.file.split(path.sep).join('/')}).${rest ? `\n\n${rest}` : ''}`;
}
