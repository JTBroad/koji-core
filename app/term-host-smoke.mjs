// Safety smoke test for term-host.mjs. Run the host (TERM_PORT=4331 node app/term-host.mjs), then: node app/term-host-smoke.mjs
// Uses state/auth.json to mint test tickets, and leaves the terminal OFF at the end.
import crypto from 'node:crypto';
import fs from 'node:fs';
import WebSocket from 'ws';

const PORT = Number(process.env.TERM_PORT || 4331);
const secret = JSON.parse(fs.readFileSync(new URL('../state/auth.json', import.meta.url), 'utf8')).secret;
const hmac = (p) => crypto.createHmac('sha256', secret).update(p).digest('base64url');
const admin = { 'x-koji-term': hmac('koji-term-admin'), 'content-type': 'application/json' };
const exp = Date.now() + 3600_000;
const ticket = `${exp}.${hmac(`koji-term-ticket:${exp}`)}`;
const ORIGIN = 'https://example-host.example-tailnet.ts.net'; // any https *.ts.net origin is trusted

const ok = (c, what) => { console.log(`${c ? 'PASS' : 'FAIL'} ${what}`); if (!c) process.exitCode = 1; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (path, body, headers = admin) => {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
/** Resolves {ws, out, opened, code} once it opens or is refused */
const open = (query, origin = ORIGIN) => new Promise((resolve) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws?${query}`, { headers: origin ? { Origin: origin } : {} });
  const r = { ws, out: '', msgs: [], opened: false, status: 0 };
  ws.on('message', (m) => { const x = JSON.parse(m.toString()); r.msgs.push(x); if (x.t === 'o') r.out += x.d; });
  ws.on('open', () => { r.opened = true; resolve(r); });
  ws.on('unexpected-response', (_req, res) => { r.status = res.statusCode; resolve(r); });
  ws.on('error', () => resolve(r));
});

ok((await call('/sessions', undefined, {})).status === 404, 'admin API without token is refused');
ok((await call('/sessions', undefined, { 'x-koji-term': 'nope' })).status === 404, 'admin API with a wrong token is refused');

await call('/enable', { on: false });
ok((await open(`ticket=${ticket}&session=new`)).status === 403, 'no shell while the terminal is off');

await call('/enable', { on: true });
ok((await call('/sessions')).data?.enabled === true, 'turning on works');
ok((await open('session=new')).status === 401, 'no ticket: refused');
ok((await open(`ticket=${exp}.forged&session=new`)).status === 401, 'forged ticket: refused');
const old = Date.now() - 1000;
ok((await open(`ticket=${old}.${hmac(`koji-term-ticket:${old}`)}&session=new`)).status === 401, 'expired ticket: refused');
ok((await open(`ticket=${ticket}&session=new`, 'https://evil.example')).status === 403, 'untrusted origin: refused');
ok((await open(`ticket=${ticket}&session=new`, null)).status === 403, 'missing origin: refused');

const a = await open(`ticket=${ticket}&session=new&cols=100&rows=30`);
ok(a.opened, 'valid ticket + origin opens a shell');
await wait(1500);
const id = a.msgs.find((m) => m.t === 's')?.id;
a.ws.send(JSON.stringify({ t: 'i', d: 'Write-Output "TERM-$(6*7)"\r' }));
await wait(1200);
ok(a.out.includes('TERM-42'), 'commands run and output comes back');

a.ws.close();
await wait(300);
const list = (await call('/sessions')).data;
ok(list.sessions.some((s) => s.id === id && s.attached === 0), 'shell keeps running after the tab closes');

const b = await open(`ticket=${ticket}&session=${id}`);
await wait(500);
ok(b.opened && b.out.includes('TERM-42'), 'reattaching replays recent output');
ok((await open(`ticket=${ticket}&session=doesnotexist`)).status === 410, 'unknown session: refused');

await call('/kill', { id });
await wait(800);
ok(!(await call('/sessions')).data.sessions.some((s) => s.id === id), 'kill closes the shell');
ok(b.msgs.some((m) => m.t === 'x'), 'attached tab is told the shell exited');

const d = await open(`ticket=${ticket}&session=new`);
await wait(1500);
const did = d.msgs.find((m) => m.t === 's')?.id;
d.ws.send(JSON.stringify({ t: 'i', d: 'node -e "console.log(\'CHILD=\'+process.pid); setInterval(()=>{},1000)"\r' }));
await wait(2500);
const childPid = Number(d.out.match(/CHILD=(\d+)/)?.[1]);
ok(childPid > 0, 'a long-running program starts inside the shell');
await call('/kill', { id: did });
await wait(1500);
let alive = true;
try { process.kill(childPid, 0); } catch { alive = false; }
ok(!alive, 'closing the shell also ends programs running inside it');

const c = await open(`ticket=${ticket}&session=new`);
await wait(800);
await call('/enable', { on: false });
await wait(800);
ok((await call('/sessions')).data.sessions.length === 0, 'turning off closes every shell');
ok(c.msgs.some((m) => m.t === 'x'), 'open tab is told when turned off');

console.log(process.exitCode ? 'Some checks failed.' : 'All checks passed.');
process.exit();
