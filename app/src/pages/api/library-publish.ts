import type { APIRoute } from 'astro';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { KOJI_HOME } from '../../lib/paths';

// The Status page's Library card: how far behind is the published engine bundle, and publish or undo it.
// Only the main agent has it (no .engine-version, and a library/ folder). All the real work is library/publish.mjs
// and library/behind.mjs; this runs them. Publishing is a production deploy, so it only runs from the user's click.
// Login and origin checks come from the middleware, like every API route.

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const LIB = path.join(KOJI_HOME, 'library');
const isMain = () => !fs.existsSync(path.join(KOJI_HOME, '.engine-version')) && fs.existsSync(path.join(LIB, 'publish.mjs'));

let busy = false;

const run = (script: string, args: string[], timeout: number) =>
  new Promise<{ ok: boolean; out: string }>((resolve) => {
    execFile(process.execPath, [path.join(LIB, script), ...args], { cwd: KOJI_HOME, windowsHide: true, timeout, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) =>
      resolve({ ok: !err, out: [stdout, stderr].filter(Boolean).join('\n').trim() || (err ? String(err.message) : '') }));
  });

// behind.mjs --json prints {source, groups: [{id, subject, files: [{path, kind}], needs}]}: pending changes grouped by commit.
const check = async () => {
  const r = await run('behind.mjs', ['--json'], 60_000);
  try {
    const j = JSON.parse(r.out);
    if (r.ok) return { main: true, state: 'ok', behind: j.groups.length, published: j.source, groups: j.groups };
  } catch { /* falls through to the error below */ }
  return { main: true, state: 'error', error: r.out };
};

// GET → {main, state: ok|error, behind, published, groups}. A copy gets {main: false}.
export const GET: APIRoute = async () => (isMain() ? json(await check()) : json({ main: false }));

// POST {action: 'publish', ids: [commit ids]} builds and deploys only those pending groups (refuses on uncommitted engine files
// and on an empty pick); {action: 'undo'} rolls back one version. {action: 'dry', ids} stops after the build. Output is returned either way.
export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  if (!isMain()) return json({ error: 'Only the main agent publishes the library.' }, 400);
  const action = String(body.action);
  const ids: string[] = Array.isArray(body.ids) ? body.ids.map(String) : [];
  if (ids.some((id) => !/^([0-9a-f]{7,40}|removed)$/.test(id))) return json({ error: 'bad commit id' }, 400);
  if (action !== 'undo' && !ids.length) return json({ error: 'Pick at least one change to ship.' }, 400);
  const args = ({ publish: ['--include', ids.join(',')], undo: ['--undo'], dry: ['--dry', '--include', ids.join(',')] } as Record<string, string[]>)[action];
  if (!args) return json({ error: 'unknown action' }, 400);
  if (busy) return json({ error: 'A publish is already running.' }, 409);
  busy = true;
  try {
    const r = await run('publish.mjs', args, 600_000);
    return r.ok ? json({ ok: true, output: r.out }) : json({ error: r.out }, 409);
  } finally {
    busy = false;
  }
};
