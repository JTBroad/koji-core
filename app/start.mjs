// Production entry: a small supervisor that runs the built server as a child process and keeps it up.
//
// Rebuild + restart: anyone writes the file state/restart (Koji via `sh app/up.sh`, or the app's button).
// The supervisor builds into dist-next/ while the old server keeps serving. On success the old server
// finishes its current job, exits, and the new build is swapped in. A failed build leaves the old server
// running. A crashed server is restarted (at most 5 times in 10 minutes). Status: state/app.json.
// Changes to this file itself need a manual restart.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopIfOtherAgent } from './own-home.mjs';
// Node built-ins only: on a new copy this file runs before the packages are there, and installs them itself.

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
stopIfOtherAgent(APP, HOME);
const STATE = path.join(HOME, 'state');
const FLAG = path.join(STATE, 'restart');
const STATUS = path.join(STATE, 'app.json');
const BUILD_LOG = path.join(HOME, 'logs', 'app-build.log');
// PORT, if set, wins; otherwise the port this instance used last time (state/app.json), else 4321.
const lastPort = (() => { try { return JSON.parse(fs.readFileSync(STATUS, 'utf8')).port; } catch { return null; } })();
const env = { ...process.env, KOJI_HOME: HOME, HOST: process.env.HOST ?? '127.0.0.1', PORT: process.env.PORT || String(lastPort ?? '4321') };
// The terminal host (term-host.mjs) listens next to the app: PORT + 10 unless TERM_PORT is set.
env.TERM_PORT = process.env.TERM_PORT || String(Number(env.PORT) + 10);
// The HTTPS port this agent uses in `tailscale serve` (443, 8443 or 10000). The terminal host mounts /term there.
// Set TS_HTTPS_PORT once; like PORT, it's remembered in state/app.json.
const lastHttps = (() => { try { return JSON.parse(fs.readFileSync(STATUS, 'utf8')).httpsPort; } catch { return null; } })();
env.TS_HTTPS_PORT = process.env.TS_HTTPS_PORT || String(lastHttps ?? '443');

let server = null; // the running server child
let termHost = null; // the terminal host child (outlives rebuilds)
let busy = false; // building or swapping
let stopping = false;
const crashes = [];
let status = {};

function setStatus(change) {
  status = { ...status, ...change, port: Number(env.PORT), termPort: Number(env.TERM_PORT), httpsPort: Number(env.TS_HTTPS_PORT), supervisorPid: process.pid, serverPid: server?.pid ?? null, termHostPid: termHost?.pid ?? null, updated: new Date().toISOString() };
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(STATUS + '.tmp', JSON.stringify(status, null, 2));
  fs.renameSync(STATUS + '.tmp', STATUS);
  console.log(`[koji-app] ${status.state}${change.message ? ': ' + change.message : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function gitHead() {
  try {
    const head = fs.readFileSync(path.join(HOME, '.git', 'HEAD'), 'utf8').trim();
    const ref = head.startsWith('ref: ') ? fs.readFileSync(path.join(HOME, '.git', head.slice(5)), 'utf8') : head;
    return ref.trim().slice(0, 7);
  } catch {
    return null;
  }
}

/** Run a command, appending its output to the build log. Resolves true on exit code 0. */
function run(cmd, args) {
  return new Promise((resolve) => {
    const out = fs.createWriteStream(BUILD_LOG, { flags: 'a' });
    out.write(`\n$ ${cmd} ${args.join(' ')}\n`);
    const opts = { cwd: APP, env, windowsHide: true };
    // On Windows npm is a .cmd file, which needs a shell. Its arguments here are fixed words.
    const p = cmd === 'npm' ? spawn([cmd, ...args].join(' '), { ...opts, shell: true }) : spawn(cmd, args, opts);
    p.stdout.pipe(out, { end: false });
    p.stderr.pipe(out, { end: false });
    p.on('error', (e) => { out.end(String(e) + '\n'); resolve(false); });
    p.on('close', (code) => { out.end(); resolve(code === 0); });
  });
}

const logTail = (n = 20) => {
  try {
    return fs.readFileSync(BUILD_LOG, 'utf8').trim().split(/\r?\n/).slice(-n).join('\n');
  } catch {
    return '';
  }
};

async function startServer() {
  const entry = path.join(APP, 'dist', 'server', 'entry.mjs');
  if (!fs.existsSync(entry)) return setStatus({ state: 'no-build', message: 'no dist/ yet: write state/restart (or run `sh app/up.sh`) to build' });
  server = spawn(process.execPath, [entry], { cwd: APP, env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true });
  const child = server;
  child.on('exit', (code) => onServerExit(child, code));
  // Ping once so the engine (clock) boots right away instead of waiting for the first browser visit.
  for (let i = 0; i < 60 && server === child; i++) {
    try {
      await fetch(`http://${env.HOST}:${env.PORT}/api/health`);
      return setStatus({ state: 'running', since: new Date().toISOString(), commit: gitHead(), message: '' });
    } catch {
      await sleep(500);
    }
  }
}

function onServerExit(child, code) {
  if (server !== child) return;
  server = null;
  if (stopping || child.draining) return; // expected: shutdown or restart swap
  const now = Date.now();
  crashes.push(now);
  while (crashes.length && now - crashes[0] > 10 * 60_000) crashes.shift();
  if (crashes.length > 5) return setStatus({ state: 'crash-loop', message: `server exited ${crashes.length} times in 10 min; fix it, then write state/restart` });
  setStatus({ state: 'crashed', message: `server exited (code ${code}); restarting in 3 s` });
  setTimeout(() => !server && !busy && startServer(), 3000);
}

/** Ask the server to finish its current job and exit. Resolves when it's gone. */
function stopServer() {
  const child = server;
  if (!child) return Promise.resolve();
  child.draining = true;
  return new Promise((resolve) => {
    child.once('exit', resolve);
    try {
      child.send('drain');
    } catch {
      child.kill();
    }
  });
}

async function swapDirs() {
  const dist = path.join(APP, 'dist'), next = path.join(APP, 'dist-next'), old = path.join(APP, 'dist-old');
  for (let i = 0; ; i++) {
    try {
      if (fs.existsSync(dist)) {
        fs.rmSync(old, { recursive: true, force: true });
        fs.renameSync(dist, old);
      }
      fs.renameSync(next, dist);
      break;
    } catch (e) {
      if (i >= 10) {
        if (!fs.existsSync(dist) && fs.existsSync(old)) fs.renameSync(old, dist); // put the last good build back
        throw e;
      }
      await sleep(500); // Windows can hold a lock briefly after the server exits
    }
  }
  fs.rmSync(old, { recursive: true, force: true });
}

/** A failed build keeps the old server, or starts the last good build if none is running. */
async function failed(what) {
  const message = `${what}; ${server ? 'the old server is still running' : 'starting the last good build'}`;
  fs.rmSync(path.join(APP, 'dist-next'), { recursive: true, force: true });
  setStatus({ state: 'build-failed', message, build: { ok: false, at: new Date().toISOString(), message: what, log: logTail() } });
  if (!server) await startServer();
}

async function rebuild(reason) {
  busy = true;
  try {
    fs.mkdirSync(path.dirname(BUILD_LOG), { recursive: true });
    fs.writeFileSync(BUILD_LOG, `rebuild ${new Date().toISOString()}${reason ? ' (' + reason + ')' : ''}\n`);
    setStatus({ state: 'building', requested: reason || '', message: '', build: null });
    // Dependencies changed (package-lock.json newer than the installed tree): install first.
    const lock = path.join(APP, 'package-lock.json'), installed = path.join(APP, 'node_modules', '.package-lock.json');
    if (!fs.existsSync(installed) || fs.statSync(lock).mtimeMs > fs.statSync(installed).mtimeMs) {
      if (!(await run('npm', ['install']))) return failed('npm install failed');
    }
    fs.rmSync(path.join(APP, 'dist-next'), { recursive: true, force: true });
    if (!(await run(process.execPath, [path.join(APP, 'node_modules', 'astro', 'bin', 'astro.mjs'), 'build', '--outDir', 'dist-next']))) {
      return failed('build failed');
    }
    setStatus({ state: 'swapping', message: server ? 'waiting for the current job to finish' : '' });
    await stopServer();
    await swapDirs();
    setStatus({ build: { ok: true, at: new Date().toISOString(), message: reason || '' } });
    crashes.length = 0;
    await startServer();
  } catch (e) {
    await failed(String(e?.message ?? e));
  } finally {
    busy = false;
  }
}

/** Start the terminal host once; restart it if it dies (backing off), but never on app rebuilds. */
const termCrashes = [];
function startTermHost() {
  if (stopping) return;
  const child = spawn(process.execPath, [path.join(APP, 'term-host.mjs')], { cwd: APP, env, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  termHost = child;
  child.on('exit', (code) => {
    if (termHost === child) termHost = null;
    if (stopping || code === 3) return; // 3: node-pty missing, the terminal stays off
    const now = Date.now();
    termCrashes.push(now);
    while (termCrashes.length && now - termCrashes[0] > 10 * 60_000) termCrashes.shift();
    if (termCrashes.length > 5) return console.log('[koji-app] terminal host keeps exiting; not restarting it until the app restarts');
    console.log(`[koji-app] terminal host exited (code ${code}); restarting in 3 s`);
    setTimeout(startTermHost, 3000);
  });
}

// Watch for a restart request. Polling a file works the same on every OS.
setInterval(() => {
  if (busy || stopping || !fs.existsSync(FLAG)) return;
  let reason = '';
  try {
    reason = fs.readFileSync(FLAG, 'utf8').trim().slice(0, 200);
    fs.rmSync(FLAG);
  } catch {
    return;
  }
  rebuild(reason);
}, 2000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    stopping = true;
    server?.kill();
    termHost?.kill();
    setStatus({ state: 'stopped', message: '' });
    process.exit(0);
  });
}

fs.rmSync(FLAG, { force: true }); // a fresh start is already a restart
setStatus({ state: 'starting', message: '' });
// The terminal host needs installed packages, so on a new copy it starts after the first build.
const hasPackages = fs.existsSync(path.join(APP, 'node_modules', '.package-lock.json'));
if (hasPackages) startTermHost();
if (process.argv.includes('--rebuild') || !fs.existsSync(path.join(APP, 'dist', 'server', 'entry.mjs'))) await rebuild('fresh start');
else await startServer();
if (!hasPackages) {
  startTermHost();
  setStatus({}); // records its pid
}
