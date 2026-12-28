// The local model server (llama.cpp's llama-server) that the OpenCode harness talks to.
//   node app/local-model.mjs start | stop | status
// What to run is in state/local-model.json (this computer only, not in git):
//   { "bin": "downloads/tools/llama.cpp/llama-server.exe", "port": 8081, "args": ["-m", "downloads/models/x.gguf", ...] }
// Paths are read from the Koji folder. The app starts it when an OpenCode chat needs it. Put --sleep-idle-seconds in
// args: the server then gives its memory back when nobody uses it, and loads the model again on the next message.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const STATE = path.join(HOME, 'state');
const PID = path.join(STATE, 'local-model.pid');
export const LOG = path.join(STATE, 'local-model.log');

export function config(home = HOME) {
  try { return JSON.parse(fs.readFileSync(path.join(home, 'state', 'local-model.json'), 'utf8')); } catch { return null; }
}
export const baseUrl = (c) => `http://127.0.0.1:${c?.port ?? 8081}`;

/** 'ready', 'loading' (up, still reading the model in) or 'off'. */
export async function health(c = config()) {
  try {
    const r = await fetch(`${baseUrl(c)}/health`, { signal: AbortSignal.timeout(3000) });
    return r.ok ? 'ready' : r.status === 503 ? 'loading' : 'off';
  } catch { return 'off'; }
}

/** Wait for it to be ready. Returns '' or why it isn't. */
export async function waitReady(c = config(), ms = 300_000) {
  const end = Date.now() + ms;
  let offs = 0;
  while (Date.now() < end) {
    const h = await health(c);
    if (h === 'ready') return '';
    offs = h === 'off' ? offs + 1 : 0;
    if (offs > 20) break; // about 20 s with nothing listening: it didn't start
    await new Promise((r) => setTimeout(r, 1000));
  }
  return `The local model isn't running. See why in ${LOG}, or try: node app/local-model.mjs start`;
}

const savedPid = () => { try { return Number(fs.readFileSync(PID, 'utf8')) || null; } catch { return null; } };
/** Our server's pid, only if that pid is still the program we started (Windows and Linux reuse pids). */
function alive(c) {
  const pid = savedPid();
  if (!pid) return null;
  const name = path.basename(c?.bin ?? 'llama-server').replace(/\.exe$/i, '');
  const r = process.platform === 'win32'
    ? spawnSync('tasklist', ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
    : spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8' });
  return (r.stdout ?? '').includes(name) ? pid : null;
}

export async function start(c = config()) {
  if (!c) return { ok: false, text: 'No local model is set up on this computer (state/local-model.json is missing).' };
  const h = await health(c);
  if (h !== 'off') return { ok: true, text: `Already on (${h}) at ${baseUrl(c)}.` };
  if (alive(c)) return { ok: true, text: 'Starting.' };
  const bin = path.resolve(HOME, c.bin);
  if (!fs.existsSync(bin)) return { ok: false, text: `Can't find ${bin}.` };
  const log = fs.openSync(LOG, 'w');
  const p = spawn(bin, ['--host', '127.0.0.1', '--port', String(c.port ?? 8081), ...(c.args ?? [])], { cwd: HOME, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
  fs.closeSync(log);
  const err = await new Promise((r) => { p.once('error', (e) => r(e.message)); p.once('spawn', () => r('')); });
  if (err) return { ok: false, text: err };
  fs.writeFileSync(PID, String(p.pid));
  p.unref();
  return { ok: true, text: `Starting at ${baseUrl(c)}. Log: ${LOG}` };
}

export async function stop(c = config()) {
  const pid = alive(c);
  if (!pid) return { ok: true, text: (await health(c)) === 'off' ? 'It is off.' : 'Something else is using that port; it was not started from here, so it was left alone.' };
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }); else process.kill(pid);
  fs.rmSync(PID, { force: true });
  return { ok: true, text: 'Stopped.' };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const c = config();
  const cmd = process.argv[2] ?? 'status';
  const r = cmd === 'start' ? await start(c) : cmd === 'stop' ? await stop(c)
    : cmd === 'status' ? { ok: true, text: c ? `${await health(c)} at ${baseUrl(c)}` : 'No local model is set up here.' }
    : { ok: false, text: 'Usage: node app/local-model.mjs start | stop | status' };
  console.log(r.text);
  process.exitCode = r.ok ? 0 : 1;
}
