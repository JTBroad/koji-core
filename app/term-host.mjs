// Terminal host: real shells for the app's Terminal page.
//
// Runs as its own process (started by start.mjs) so app rebuilds don't kill open shells. Sessions keep running
// when the browser tab closes or the phone sleeps; reopening the page reattaches and replays recent output.
//
// Safety:
// - Off by default. state/terminal.json { "enabled": true } turns it on (the Terminal page has the switch).
//   Turning it off kills every session and removes the /term path from `tailscale serve`.
// - Listens on 127.0.0.1 only. Remotely it's reached as https://<machine>.<tailnet>.ts.net/term (tailnet only).
// - A browser needs a ticket to open a shell: the app mints one only after the password is typed again
//   (api/terminal.ts). Tickets are HMAC-signed with the login secret in state/auth.json and expire.
// - The small admin API (list/kill/enable) needs a token derived from the same secret, so only the app can call it.
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

// node-pty is optional (it's a native build that can fail on a fresh Linux box). Without it the web terminal is off and
// everything else runs. Exit code 3 tells start.mjs not to keep restarting this host.
const pty = await import('node-pty').then((m) => m.default, () => null);
if (!pty) {
  console.log('[term-host] node-pty is not installed, so the web terminal is off. Run `node app/doctor.mjs` for why.');
  process.exit(3);
}

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
const STATE = path.join(HOME, 'state');
const AUTH_FILE = path.join(STATE, 'auth.json');
const CONF_FILE = path.join(STATE, 'terminal.json');
const PORT = Number(process.env.TERM_PORT || 4331);
const HTTPS_PORT = Number(process.env.TS_HTTPS_PORT || 443);

const MAX_SESSIONS = 6;
const SCROLLBACK_CHARS = 256 * 1024;
/** A session nobody has looked at for this long is closed */
const DETACHED_LIMIT_MS = 24 * 60 * 60 * 1000;

const log = (...a) => console.log('[koji-term]', ...a);
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const secret = () => readJson(AUTH_FILE, null)?.secret ?? null;
const hmac = (key, payload) => crypto.createHmac('sha256', key).update(payload).digest('base64url');
const sameText = (a, b) => {
  if (typeof a !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y); // byte lengths: non-ASCII would throw
};

const isEnabled = () => readJson(CONF_FILE, {}).enabled === true;
function setEnabled(on) {
  fs.mkdirSync(STATE, { recursive: true });
  fs.writeFileSync(CONF_FILE, JSON.stringify({ enabled: !!on, updated: new Date().toISOString() }, null, 2));
  if (!on) for (const s of sessions.values()) killSession(s);
  tailscalePath(on);
}

/** Add or remove https://<machine>[:port]/term in `tailscale serve`, on this agent's HTTPS port (so two agents on one
 *  machine don't fight over 443). No Tailscale: local only, nothing to do. */
function tailscalePath(on) {
  const args = ['serve', '--bg', `--https=${HTTPS_PORT}`, '--set-path', '/term', on ? `http://127.0.0.1:${PORT}` : 'off'];
  const p = spawn('tailscale', args, { windowsHide: true, stdio: 'ignore' });
  p.on('error', () => log('tailscale not found; terminal is local only'));
  p.on('exit', (code) => log(`tailscale /term ${on ? 'on' : 'off'} (exit ${code})`));
}

/** Token the app sends on admin calls */
const adminToken = (key) => hmac(key, 'koji-term-admin');

/** Ticket = "<expiry ms>.<sig>", minted by the app after the password check */
function validTicket(ticket) {
  const key = secret();
  if (!key || typeof ticket !== 'string') return false;
  const [exp, sig] = ticket.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  return sameText(sig, hmac(key, `koji-term-ticket:${exp}`));
}

function trustedOrigin(origin) {
  if (!origin) return false; // browsers always send Origin on WebSockets
  try {
    const u = new URL(origin);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || (u.protocol === 'https:' && u.hostname.endsWith('.ts.net'));
  } catch {
    return false;
  }
}

function defaultShell() {
  if (os.platform() !== 'win32') return { file: process.env.SHELL || '/bin/bash', args: ['-l'] };
  try {
    execFileSync('where', ['pwsh'], { stdio: 'ignore', windowsHide: true });
    return { file: 'pwsh.exe', args: ['-NoLogo'] };
  } catch {
    return { file: 'powershell.exe', args: ['-NoLogo'] };
  }
}

// ---------- sessions ----------

/** Close a shell and everything started inside it (a running `claude` included). On Windows, node-pty only
 *  reliably ends the shell itself, so take down the whole process tree first. */
function killSession(s) {
  endSession(s, null); // tell the tabs now; the pty's own exit event can lag after a forced kill
  if (os.platform() === 'win32') {
    try { execFileSync('taskkill', ['/PID', String(s.pty.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* already gone */ }
  }
  try { s.pty.kill(); } catch { /* already gone */ }
}

/** Remove a session and tell its tabs, once (closed from here, or the shell exited by itself) */
function endSession(s, exitCode) {
  if (sessions.get(s.id) !== s) return;
  sessions.delete(s.id);
  const msg = JSON.stringify({ t: 'x', code: exitCode });
  for (const ws of s.clients) { ws.send(msg); ws.close(1000, 'shell exited'); }
  log(`session ${s.id} ended${exitCode === null ? ' (closed)' : ` (exit ${exitCode})`}; ${sessions.size} open`);
}

/** @type {Map<string, {id:string, title:string, pty:any, buffer:string, clients:Set<any>, createdAt:number, lastSeen:number, cols:number, rows:number}>} */
const sessions = new Map();
let counter = 0;

function createSession(cols, rows) {
  const shell = defaultShell();
  const id = crypto.randomBytes(6).toString('base64url');
  const env = { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', KOJI_TERMINAL: '1' };
  delete env.TERM_PORT;
  const p = pty.spawn(shell.file, shell.args, { name: 'xterm-256color', cols, rows, cwd: HOME, env });
  const s = { id, title: `${path.basename(shell.file, '.exe')} ${++counter}`, pty: p, buffer: '', clients: new Set(), createdAt: Date.now(), lastSeen: Date.now(), cols, rows };
  p.onData((data) => {
    s.buffer = (s.buffer + data).slice(-SCROLLBACK_CHARS);
    const msg = JSON.stringify({ t: 'o', d: data });
    for (const ws of s.clients) ws.send(msg);
  });
  p.onExit(({ exitCode }) => endSession(s, exitCode));
  sessions.set(id, s);
  log(`session ${id} started (${shell.file}); ${sessions.size} open`);
  return s;
}

function attach(ws, s) {
  s.clients.add(ws);
  s.lastSeen = Date.now();
  ws.send(JSON.stringify({ t: 's', id: s.id, title: s.title }));
  if (s.buffer) ws.send(JSON.stringify({ t: 'o', d: s.buffer }));

  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    if (m.t === 'i' && typeof m.d === 'string') s.pty.write(m.d);
    else if (m.t === 'r' && Number.isInteger(m.c) && Number.isInteger(m.r) && m.c > 0 && m.r > 0 && m.c < 1000 && m.r < 500) {
      s.cols = m.c; s.rows = m.r;
      s.pty.resize(m.c, m.r);
    }
    s.lastSeen = Date.now();
  });
  ws.on('close', () => { s.clients.delete(ws); s.lastSeen = Date.now(); });
}

// Close sessions nobody has looked at in a long time.
setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.clients.size === 0 && now - s.lastSeen > DETACHED_LIMIT_MS) { log(`session ${s.id} idle, closing`); killSession(s); }
  }
}, 60_000).unref();

// ---------- HTTP admin API + WebSocket ----------

const listSessions = () => [...sessions.values()].map((s) => ({
  id: s.id, title: s.title, createdAt: s.createdAt, lastSeen: s.lastSeen, attached: s.clients.size,
}));

const sendJson = (res, status, data) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
};

const server = http.createServer(async (req, res) => {
  const key = secret();
  if (!key || !sameText(req.headers['x-koji-term'], adminToken(key))) return sendJson(res, 404, { error: 'not found' });

  let body = {};
  if (req.method === 'POST') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); } catch { /* empty */ }
  }

  const url = new URL(req.url, 'http://x');
  if (req.method === 'GET' && url.pathname === '/sessions') return sendJson(res, 200, { enabled: isEnabled(), sessions: listSessions(), max: MAX_SESSIONS });
  if (req.method === 'POST' && url.pathname === '/enable') { setEnabled(body.on === true); return sendJson(res, 200, { enabled: isEnabled() }); }
  if (req.method === 'POST' && url.pathname === '/kill') {
    const s = sessions.get(String(body.id));
    if (s) killSession(s);
    return sendJson(res, 200, { ok: !!s });
  }
  sendJson(res, 404, { error: 'not found' });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  const refuse = (code, why) => {
    socket.write(`HTTP/1.1 ${code} ${why}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  };
  if (url.pathname !== '/ws') return refuse(404, 'Not Found');
  if (!isEnabled()) return refuse(403, 'Terminal is off');
  if (!trustedOrigin(req.headers.origin)) return refuse(403, 'Untrusted origin');
  if (!validTicket(url.searchParams.get('ticket'))) return refuse(401, 'Unlock required');

  const want = url.searchParams.get('session');
  let s = want && want !== 'new' ? sessions.get(want) : undefined;
  if (want && want !== 'new' && !s) return refuse(410, 'Session gone');
  if (!s && sessions.size >= MAX_SESSIONS) return refuse(429, 'Too many sessions');

  wss.handleUpgrade(req, socket, head, (ws) => {
    if (!s) {
      const cols = Math.min(Math.max(Number(url.searchParams.get('cols')) || 100, 20), 400);
      const rows = Math.min(Math.max(Number(url.searchParams.get('rows')) || 30, 5), 200);
      s = createSession(cols, rows);
    }
    attach(ws, s);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  log(`listening on 127.0.0.1:${PORT}; ${isEnabled() ? 'on' : 'off'}`);
  tailscalePath(isEnabled()); // keep the /term path in step with the switch
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const s of sessions.values()) killSession(s);
    process.exit(0);
  });
}
