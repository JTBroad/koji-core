import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR, readJson, writeJson } from './paths';
import { listProjects } from './projects';
import { listChats, setChatProject } from './chats';

// Project suggestions for the chat list: "Group these chats as <name>?" or "Move these into <project>?", answered Yes / No.
// Written by the dream cycle (see .claude/skills/dream-cycle), read and answered by the app. Answers stay in the file,
// so a No is never asked again: the dream cycle skips any project + chat it finds already answered.

export interface Suggestion {
  id: string; // short slug, unique in the file
  kind: 'new' | 'move'; // new = make the project, then file the chats; move = file into a project that exists
  project: string; // projects/<project>/
  goal?: string; // kind new: the first line of the new project.md
  chats: string[]; // chat ids
  why: string; // one short line shown under the suggestion
  status: 'open' | 'yes' | 'no';
  created: string;
  answered?: string;
}

const FILE = path.join(STATE_DIR, 'project-suggestions.json');
const NAME = /^[a-z0-9-]+$/;
const all = () => readJson<Suggestion[]>(FILE, []);

/** Open suggestions that still make sense: chats that exist, aren't archived, and aren't already in that project. */
export function openSuggestions() {
  const chats = new Map(listChats().map((c) => [c.id, c]));
  const projects = new Set(listProjects().map((p) => p.name));
  return all()
    .filter((s) => s.status === 'open' && NAME.test(s.project) && (s.kind === 'new' || projects.has(s.project)))
    .map((s) => ({ ...s, kind: projects.has(s.project) ? ('move' as const) : s.kind, chats: s.chats.filter((id) => chats.has(id) && !chats.get(id)!.archived && chats.get(id)!.project !== s.project) }))
    .filter((s) => s.chats.length);
}

/** Yes: make the project if needed and file the chats. No: just remember it. Returns repo paths to commit, or an error. */
export function answerSuggestion(id: string, yes: boolean): { paths: string[]; project: string; filed: number } | { error: string } {
  const list = all();
  const s = list.find((x) => x.id === id);
  if (!s || s.status !== 'open') return { error: 'That suggestion is gone.' };
  const paths: string[] = [];
  let filed = 0;
  if (yes) {
    if (!NAME.test(s.project)) return { error: 'Bad project name.' };
    const dir = path.join(KOJI_HOME, 'projects', s.project);
    if (!fs.existsSync(path.join(dir, 'project.md'))) {
      // planning, not active: the heartbeat drafts tasks only for active projects, and a chat group needs none
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'project.md'), `---\nname: ${s.project}\nstatus: planning     # planning | active | paused | done\npath:\n---\n${(s.goal ?? s.why).trim()}\n\nMade from a chat-list suggestion (${new Date().toISOString().slice(0, 10)}).\n`);
      paths.push(`projects/${s.project}/project.md`);
      const index = path.join(KOJI_HOME, 'projects', '_index.md');
      try {
        const text = fs.readFileSync(index, 'utf8');
        if (!text.includes(`(${s.project}/project.md)`)) {
          fs.writeFileSync(index, text.replace(/\s*$/, '') + `\n| [${s.project}](${s.project}/project.md) | (chat group) |\n`);
          paths.push('projects/_index.md');
        }
      } catch { /* no index: the folder alone is enough */ }
    }
    filed = setChatProject(s.chats, s.project);
  }
  s.status = yes ? 'yes' : 'no';
  s.answered = new Date().toISOString();
  writeJson(FILE, list);
  return { paths, project: s.project, filed };
}
