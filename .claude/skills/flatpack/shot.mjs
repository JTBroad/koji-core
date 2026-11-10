#!/usr/bin/env node
// Screenshot a flatpack page so Koji can look at it before handing it over.
// Usage: node .claude/skills/flatpack/shot.mjs pages/<slug>.html [--pdf]
// Writes work/flatpack/<slug>-<width>-<n>.png (phone 390 and desktop 1000, cut into screen-sized pieces),
// and with --pdf also downloads/manuals/<slug>.pdf (the print version, to send or print).
// Prints any element that sticks out past the page width (horizontal scroll on a phone).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const file = process.argv[2];
const wantPdf = process.argv.includes('--pdf');
if (!file || !fs.existsSync(file)) { console.error('Usage: node shot.mjs pages/<slug>.html [--pdf]'); process.exit(1); }
const slug = path.basename(file, '.html');
const chrome = process.env.CHROME ?? [
  'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find((p) => fs.existsSync(p));
if (!chrome) { console.error('No Chrome or Edge found; set CHROME=<path>.'); process.exit(1); }

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-flatpack-'));
const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
const portFile = path.join(profile, 'DevToolsActivePort');
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise((r) => setTimeout(r, 100));
const [port] = fs.readFileSync(portFile, 'utf8').split('\n');
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m.result ?? {}); waiting.delete(m.id); } });
const send = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true })).result?.value;

const outDir = 'work/flatpack';
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.startsWith(slug + '-')) fs.rmSync(path.join(outDir, f));
const url = pathToFileURL(path.resolve(file)).href;
const pieceHeight = { 390: 1200, 1000: 1100 };
const written = [];
for (const width of [390, 1000]) {
  await send('Emulation.setDeviceMetricsOverride', { width, height: pieceHeight[width], deviceScaleFactor: 1, mobile: width < 600 });
  await send('Page.navigate', { url });
  await new Promise((r) => setTimeout(r, 800));
  // Compare to the device width, not innerWidth: mobile Chrome widens innerWidth to fit content.
  // Skip anything inside a scroll or clip box (a wide table in overflow:auto is fine on a phone).
  const wide = await evaluate(`[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > ${width} + 1 && !(function boxed(p) { for (; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; })(e.parentElement)).slice(0, 5).map(e => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : ''))`);
  if (wide?.length) console.log(`WIDE at ${width}px: ${wide.join(', ')}`);
  const height = await evaluate('document.documentElement.scrollHeight');
  for (let y = 0, n = 1; y < height; y += pieceHeight[width], n++) {
    const h = Math.min(pieceHeight[width], height - y);
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width, height: h, scale: 1 } });
    const out = `${outDir}/${slug}-${width}-${n}.png`;
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    written.push(out);
  }
}
if (wantPdf) {
  fs.mkdirSync('downloads/manuals', { recursive: true });
  const { data } = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
  fs.writeFileSync(`downloads/manuals/${slug}.pdf`, Buffer.from(data, 'base64'));
  written.push(`downloads/manuals/${slug}.pdf`);
}
console.log(written.join('\n'));
ws.close();
browser.kill();
setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} process.exit(0); }, 300);
