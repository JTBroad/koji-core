import type { APIRoute } from 'astro';
import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR, readJson, writeJson } from '../../lib/paths';
import { VERSION, sourcePath, reachable, run, askRestart, getAuto, setAutoEnabled } from '../../lib/engineupdate';
import { isGitUrl } from '../../../auto-update.mjs';

// The Status page's Engine card: is a newer engine available (from the base repo's git URL, or a Koji folder), and bring it in.
// Only copies have it (a copy has .engine-version). All the real work is app/sync-engine.mjs; this runs it.
// Login and origin checks come from the middleware, like every API route.

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const SETTING = path.join(STATE_DIR, 'engine-source.json');
const CONFLICTS = path.join(KOJI_HOME, '.engine-conflicts');
const LIBRARY = 'library';

/** Conflicts still waiting for a choice (sync-engine --resolve), as paths like "brain/router.md". */
const listConflicts = (rel = ''): string[] => {
  const dir = path.join(CONFLICTS, rel);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? listConflicts(`${rel}${d.name}/`) : [`${rel}${d.name}`]));
};

const check = async () => {
  if (!fs.existsSync(VERSION)) return { copy: false };
  const info = readJson<{ source?: string; date?: string; version?: string }>(VERSION, {});
  const source = sourcePath();
  const base = { copy: true, auto: getAuto(), source, have: String(info.source ?? '').slice(0, 7), haveVersion: info.version ?? null, date: info.date ?? null, conflicts: listConflicts() };
  if (!source) return { ...base, state: 'unset' };
  if (!reachable(source)) return { ...base, state: 'missing' };
  const r = await run([source, '--json']);
  if (!r.ok) return { ...base, state: 'error', error: r.out };
  try {
    return { ...base, state: 'ok', ...JSON.parse(r.out.split('\n').pop()!) };
  } catch {
    // An older sync script ignores --json and prints a plain report: one terminal run of the new one fixes that.
    return { ...base, state: 'error', error: `This copy's sync script is too old for the button. Run once in this folder: node app/sync-engine.mjs "${source}" --apply` };
  }
};

// GET → the dry run, as {copy, source, state: unset|missing|error|ok, behind, counts, files, conflicts}.
export const GET: APIRoute = async () => json(await check());

// POST {action: 'source', path} remembers where to look. POST {action: 'apply'} writes the update as one commit
// and, because app/ may have changed, asks the supervisor to rebuild and restart.
// POST {action: 'resolve', path, choice: 'mine'|'theirs'} finishes one conflict (one commit, undone with git revert HEAD).
export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  if (!fs.existsSync(VERSION)) return json({ error: 'This is the main agent, not a copy, so there is nothing to update from.' }, 400);
  if (body.action === 'source') {
    const p = String(body.path ?? '').trim().replace(/^"|"$/g, '');
    const asIs = !p || p === LIBRARY || isGitUrl(p); // a git URL or `library` is kept as typed; a folder is made absolute
    if (!asIs && !fs.existsSync(p)) return json({ error: "That folder doesn't exist on this machine." }, 400);
    writeJson(SETTING, { path: asIs ? p : path.resolve(p) });
    return json(await check());
  }
  if (body.action === 'auto') {
    setAutoEnabled(body.enabled === true);
    return json(await check());
  }
  if (body.action === 'apply') {
    const source = sourcePath();
    if (!source || !reachable(source)) return json({ error: 'Set where the update comes from first.' }, 400);
    const r = await run([source, '--apply']);
    if (!r.ok) return json({ error: r.out }, 409);
    return json({ ok: true, output: r.out, restart: askRestart() });
  }
  if (body.action === 'resolve') {
    // Only a path the card listed is passed on: the request can't name any other file.
    const file = String(body.path ?? '');
    if (!listConflicts().includes(file) || !['mine', 'theirs'].includes(body.choice)) return json({ error: 'No open conflict for that file.' }, 400);
    const r = await run(['--resolve', file, body.choice]);
    if (!r.ok) return json({ error: r.out }, 409);
    return json({ ok: true, output: r.out });
  }
  return json({ error: 'unknown action' }, 400);
};
