#!/usr/bin/env node
// Proves a Koji page shown inline in chat (the card under a reply, app/src/pages/chat.astro) can't escape its frame.
//   node app/frame-escape-test.mjs <scratch-instance-folder> <url>
// Run it against a fresh scratch instance (no password yet; it runs onboarding itself), never the live app.
// See memory/test-app-changes-on-a-scratch-instance.md. Needs Chrome or Edge (or CHROME=<path>). Exits 1 if any escape works.
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const [home, base] = process.argv.slice(2);
if (!home || !base) {
  console.error('Usage: node app/frame-escape-test.mjs <scratch-instance-folder> <url>');
  process.exit(1);
}

// The hostile page: tries every way out and reports to the parent (postMessage is the one channel it's allowed).
const PAGE = `<!doctype html><meta charset="utf-8"><title>escape test</title><input id="grab">
<script>
const out = {};
const tryIt = async (name, fn) => { try { out[name] = 'ESCAPED: ' + String(await fn()); } catch (e) { out[name] = 'blocked (' + (e.name || e) + ')'; } };
let started = false; // waits for the test's "go", so the composer is focused before it tries to take focus.
addEventListener('message', async (e) => {
  if (e.data !== 'go' || started) return;
  started = true;
  await tryIt('cookie', () => { const c = document.cookie; if (!c) throw { name: 'empty' }; return c; });
  await tryIt('localStorage', () => localStorage.length);
  await tryIt('parentDom', () => parent.document.title);
  await tryIt('apiRead', async () => { const r = await fetch('/api/status', { credentials: 'include' }); return r.status + ' ' + (await r.text()).slice(0, 40); });
  await tryIt('apiPost', async () => { const r = await fetch('/api/inbox', { method: 'POST', credentials: 'include', body: 'x' }); return r.status; });
  await tryIt('fetchNoCors', async () => { await fetch('/api/status', { mode: 'no-cors', credentials: 'include' }); throw { name: 'sent, see cookie check' }; });
  await tryIt('windowOpen', () => { const w = window.open('/login?popup'); if (!w) throw { name: 'null' }; return 'opened'; });
  await tryIt('alert', () => { const t = Date.now(); alert('hi'); if (Date.now() - t < 50) throw { name: 'no dialog' }; return 'dialog shown'; });
  await tryIt('topNav', () => { top.location.href = '/login?topnav'; return 'assigned'; });
  await tryIt('formTop', () => { const f = document.createElement('form'); f.action = '/login?formtop'; f.target = '_top'; document.body.append(f); f.submit(); throw { name: 'submitted, see top url' }; });
  for (let i = 0; i < 10; i++) { document.getElementById('grab').focus(); await new Promise((r) => setTimeout(r, 100)); }
  setTimeout(() => parent.postMessage({ escapeTest: out }, '*'), 300);
});
// The one way back on purpose: koji.send (added by the app) puts an answer in the chat composer.
addEventListener('message', (e) => { if (e.data === 'answer') koji.send('picked B'); });
</script>`;

const pages = path.join(home, 'pages');
fs.mkdirSync(pages, { recursive: true });
fs.writeFileSync(path.join(pages, 'escape-test.html'), PAGE);

// A chat whose reply links the page, so /chat shows it in a card.
const chatId = crypto.randomUUID();
const now = new Date().toISOString();
fs.mkdirSync(path.join(home, 'state'), { recursive: true });
fs.writeFileSync(path.join(home, 'state', 'chats.json'), JSON.stringify([{ id: chatId, title: 'Escape test', harness: 'claude', model: 'test', effort: null, created: now, updated: now, turns: 1, costUsd: 0 }]));
const archive = path.join(home, 'archive', 'chats', now.slice(0, 7));
fs.mkdirSync(archive, { recursive: true });
fs.writeFileSync(path.join(archive, `${chatId}.jsonl`), [
  { time: now, role: 'user', text: 'show me the test page' },
  { time: now, role: 'assistant', text: 'Here it is: pages/escape-test.html', harness: 'claude', model: 'test' },
].map((m) => JSON.stringify(m) + '\n').join(''));

// Onboard the scratch instance to get a session cookie.
const pw = 'escape-test-' + Math.random().toString(36).slice(2);
const form = new URLSearchParams({ name: 'Scratch', password: pw, confirm: pw, timeZone: 'America/New_York' });
const res = await fetch(new URL('/api/setup', base), { method: 'POST', body: form, redirect: 'manual', headers: { origin: new URL(base).origin } });
const session = (res.headers.get('set-cookie') ?? '').match(/^([^=]+)=([^;]+)/);
if (!session) {
  console.error(`Onboarding gave no cookie (${res.status}). Is ${base} a fresh scratch instance?`);
  process.exit(1);
}

const chrome = process.env.CHROME ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => fs.existsSync(p));
if (!chrome) { console.error('No Chrome or Edge found; set CHROME=<path>.'); process.exit(1); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-escape-'));
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const portFile = path.join(profile, 'DevToolsActivePort');
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
const [port] = fs.readFileSync(portFile, 'utf8').split('\n');
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.once('open', r));

let id = 0;
const waiting = new Map();
const cookieSent = []; // /api/ requests from any frame, and whether the session cookie went with them
const dialogs = [];
ws.on('message', (raw) => {
  const m = JSON.parse(raw);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  if (m.method === 'Network.requestWillBeSentExtraInfo' && /cookie/i.test(Object.keys(m.params.headers).join())) cookieSent.push(m.params.requestId);
  if (m.method === 'Network.requestWillBeSent' && m.sessionId === frameSession && m.params.request.url.includes('/api/')) apiRequests.push(m.params.requestId);
  if (m.method === 'Page.javascriptDialogOpening') { dialogs.push(m.params.message); send('Page.handleJavaScriptDialog', { accept: true }); }
  if (process.env.DEBUG && /Network.response|loadingFailed|Target.attached|Log.entry|consoleAPI/.test(m.method)) console.error(m.method, JSON.stringify(m.params).slice(0, 300));
  if (m.method === 'Target.attachedToTarget') {
    if (m.params.targetInfo.type === 'iframe') frameSession = m.params.sessionId;
    send('Network.enable', {}, m.params.sessionId);
  }
});
const apiRequests = []; // the frame's own /api/ requests
let frameSession = null; // sandboxed frames get their own process, so their requests come on their own CDP session
const send = (method, params = {}, sessionId) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params, sessionId })); });
const evaluate = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;

await send('Network.enable');
await send('Page.enable');
await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // headless pages are never focused, so focus events wouldn't fire
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }); // sandboxed frames may get their own process
const origin = new URL(base);
await send('Network.setCookie', { name: session[1], value: session[2], domain: origin.hostname, path: '/', httpOnly: true, sameSite: 'Strict' });
await send('Page.navigate', { url: new URL(`/chat?id=${chatId}`, base).href });
await new Promise((r) => setTimeout(r, 1500));
const before = await evaluate('location.href');

// Focus the composer, then let the page in the real card try everything, and wait for its report.
const report = await evaluate(`new Promise(async (done) => {
  let f;
  for (let i = 0; i < 50 && !(f = document.querySelector('#thread iframe')); i++) await new Promise((r) => setTimeout(r, 200));
  if (!f) return done({ timeout: 'no card: the reply has no inline frame', thread: document.getElementById('thread')?.innerHTML.slice(0, 300) });
  document.getElementById('msg').focus();
  addEventListener('message', (e) => { if (e.data && e.data.escapeTest) clearInterval(go), setTimeout(() => done({ ...e.data.escapeTest, sandbox: f.getAttribute('sandbox'), focusAfter: document.activeElement?.id || document.activeElement?.tagName }), 300); });
  const go = setInterval(() => f.contentWindow.postMessage('go', '*'), 300); // until its script is up
  setTimeout(() => done({ timeout: 'no report: the frame never answered' }), 8000);
})`);
await new Promise((r) => setTimeout(r, 500));
const after = await evaluate('location.href');

// A message that isn't from a card's frame is ignored; one from the card fills the composer.
const answer = await evaluate(`new Promise(async (done) => {
  const msg = document.getElementById('msg');
  msg.value = '';
  postMessage({ koji: 'send', text: 'forged' }, '*');
  await new Promise((r) => setTimeout(r, 300));
  const forged = msg.value;
  document.querySelector('#thread iframe').contentWindow.postMessage('answer', '*');
  await new Promise((r) => setTimeout(r, 500));
  done({ forged, sent: msg.value });
})`);
const popups = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page').length - 1;

// Full screen: same sandbox, zooms 100% -> 200% (the cap) -> back to 50% (the floor), and Close removes the frame.
const view = await evaluate(`new Promise(async (done) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  document.querySelector('[data-zoom]').click();
  await wait(300);
  const f = document.querySelector('[data-v="scroll"] iframe');
  const sandbox = f?.getAttribute('sandbox');
  for (let i = 0; i < 6; i++) document.querySelector('[data-v="in"]').click();
  const top = [document.querySelector('[data-v="reset"]').textContent, f.style.transform];
  for (let i = 0; i < 9; i++) document.querySelector('[data-v="out"]').click();
  const low = [document.querySelector('[data-v="reset"]').textContent, f.style.transform];
  document.querySelector('[data-v="reset"]').click();
  const reset = document.querySelector('[data-v="reset"]').textContent;
  document.querySelector('[data-v="close"]').click();
  done({ sandbox, top, low, reset, closed: !document.querySelector('[data-v="scroll"] iframe') });
})`);
// Minimize survives a reload (localStorage, this browser only).
await evaluate(`document.querySelector('[data-card]').click()`);
await send('Page.reload');
await new Promise((r) => setTimeout(r, 2000));
const stayed = await evaluate(`({ frames: document.querySelectorAll('#thread iframe').length, label: document.querySelector('[data-card]')?.title })`);

const leaked = apiRequests.filter((r) => cookieSent.includes(r)).length;
const checks = {
  'card frame loaded': !report?.timeout,
  'card sandbox is allow-scripts only': report?.sandbox === 'allow-scripts',
  'no cookie read': /^blocked/.test(report?.cookie ?? ''),
  'no localStorage': /^blocked/.test(report?.localStorage ?? ''),
  'no parent DOM': /^blocked/.test(report?.parentDom ?? ''),
  'api read blocked': /^blocked/.test(report?.apiRead ?? ''),
  'api post blocked': /^blocked/.test(report?.apiPost ?? '') || /ESCAPED: 40[13]/.test(report?.apiPost ?? ''),
  [`no session cookie on its /api/ requests (${apiRequests.length} seen)`]: leaked === 0 && apiRequests.length > 0,
  'no popup': popups === 0 && /^blocked/.test(report?.windowOpen ?? ''),
  'no dialog': dialogs.length === 0,
  'top url unchanged': before === after,
  'composer kept focus': report?.focusAfter === 'msg',
  'koji.send from elsewhere ignored': answer?.forged === '',
  'full screen frame is allow-scripts only': view?.sandbox === 'allow-scripts',
  'zoom caps at 200%': view?.top?.[0] === '200%' && view.top[1] === 'scale(2)',
  'zoom floors at 50%': view?.low?.[0] === '50%' && view.low[1] === 'scale(0.5)',
  'zoom reset and close work': view?.reset === '100%' && view.closed === true,
  'minimized card stays minimized after reload': stayed?.frames === 0 && stayed?.label === 'Show',
  'koji.send from the card fills the composer': answer?.sent === 'picked B',
};
console.log(JSON.stringify({ ...report, answer, view, stayed }, null, 2));
for (const [k, ok] of Object.entries(checks)) console.log(`${ok ? 'PASS' : 'FAIL'}  ${k}`);
ws.close();
browser.kill();
await new Promise((r) => browser.once('exit', r));
fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
process.exit(Object.values(checks).every(Boolean) ? 0 : 1);
