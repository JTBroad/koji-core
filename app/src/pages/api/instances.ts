import type { APIRoute } from 'astro';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { KOJI_HOME } from '../../lib/paths';

// "New agent": pick a folder on this machine and run app/new-instance.mjs to clone into it. The copy names itself at onboarding.
// Login and origin checks come from the middleware, like every API route.

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const isDir = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isEmpty = (p: string) => { try { return fs.readdirSync(p).length === 0; } catch { return false; } };

/** Where a clone into `dir` goes: `dir` itself if it's empty, else the first free `koji-copy`, `koji-copy-2`, … inside it.
 *  The copy's own onboarding asks for its name, so the folder name doesn't matter. */
function targetFor(dir: string) {
  if (isEmpty(dir)) return dir;
  for (let n = 1; ; n++) {
    const t = path.join(dir, n === 1 ? 'koji-copy' : `koji-copy-${n}`);
    if (!fs.existsSync(t) || isEmpty(t)) return t;
  }
}
const insideHome = (t: string) => { const rel = path.relative(KOJI_HOME, t); return !rel.startsWith('..') && !path.isAbsolute(rel); };

/** Windows drive letters that exist, or "/" elsewhere. */
const roots = () => process.platform === 'win32'
  ? 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`).filter(isDir)
  : ['/'];

// GET ?dir=…  → the folder's subfolders (hidden ones skipped), its parent, the drive roots, and where a clone would go.
export const GET: APIRoute = ({ url }) => {
  const asked = url.searchParams.get('dir');
  const dir = path.resolve(asked && isDir(asked) ? asked : os.homedir());
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$'))
      .map((e) => e.name).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  } catch { /* unreadable folder: show it empty */ }
  const parent = path.dirname(dir), target = targetFor(dir);
  return json({ dir, parent: parent !== dir ? parent : null, dirs, roots: roots(), sep: path.sep, home: KOJI_HOME, target, inside: insideHome(target) });
};

// POST {dir} → clone into the folder (or a fresh koji-copy folder inside it); returns the script's output (the next steps).
export const POST: APIRoute = async ({ request }) => {
  const b = await request.json().catch(() => ({}));
  const dir = String(b.dir ?? '');
  if (!isDir(dir)) return json({ error: "That folder doesn't exist." }, 400);
  const target = targetFor(path.resolve(dir));
  if (insideHome(target)) return json({ error: "The copy can't go inside this agent's own folder." }, 400);

  const script = path.join(KOJI_HOME, 'app', 'new-instance.mjs');
  const out = await new Promise<{ ok: boolean; text: string }>((resolve) => {
    execFile(process.execPath, [script, target], { cwd: KOJI_HOME, windowsHide: true, timeout: 120_000 }, (err, stdout, stderr) =>
      resolve({ ok: !err, text: (stdout + stderr).trim() || String(err?.message ?? '') }));
  });
  return out.ok ? json({ ok: true, target, output: out.text }) : json({ error: out.text || 'The copy failed.' }, 500);
};
