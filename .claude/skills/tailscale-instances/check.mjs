// Shows which app port and Tailscale HTTPS port each Koji agent on this machine uses, flags clashes, and prints
// the commands to add or fix one. Read-only: it never changes `tailscale serve`.
//   node .claude/skills/tailscale-instances/check.mjs [<other agent folder> ...]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HTTPS_PORTS = [443, 8443, 10000]; // the only ones `tailscale serve` accepts
const json = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const ts = (...a) => { try { return execFileSync('tailscale', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return null; } };

const serve = JSON.parse(ts('serve', 'status', '--json') ?? '{}');
const host = (JSON.parse(ts('status', '--json') ?? '{}').Self?.DNSName ?? '<machine>.<tailnet>.ts.net').replace(/\.$/, '');
// https port -> { path: target } from Tailscale's side
const served = {};
for (const [hp, w] of Object.entries(serve.Web ?? {})) {
  for (const [p, h] of Object.entries(w.Handlers ?? {})) (served[hp.split(':').pop()] ??= {})[p] = h.Proxy ?? h.Path ?? h.Text ?? '?';
}

const folders = [HERE, ...process.argv.slice(2).map((f) => path.resolve(f))];
const rows = folders.map((dir) => {
  const st = json(path.join(dir, 'state', 'app.json')) ?? {};
  const term = json(path.join(dir, 'state', 'terminal.json'))?.enabled === true;
  return { name: path.basename(dir), dir, port: st.port, httpsPort: st.httpsPort ?? 443, term, running: !!st.supervisorPid };
});

console.log(`Machine: ${host}\n`);
console.log('agent'.padEnd(14), 'app port'.padEnd(9), 'https'.padEnd(6), 'terminal'.padEnd(9), 'tailscale serve says');
for (const r of rows) {
  const root = served[r.httpsPort]?.['/'];
  const want = `http://127.0.0.1:${r.port}`;
  const verdict = !root ? 'NOT SERVED' : root === want ? 'ok' : `CLASH: :${r.httpsPort} points at ${root}`;
  console.log(r.name.padEnd(14), String(r.port ?? '?').padEnd(9), String(r.httpsPort).padEnd(6), (r.term ? 'on' : 'off').padEnd(9), verdict);
  if (!root) console.log(`${''.padEnd(14)} fix: tailscale serve --bg --https=${r.httpsPort} ${r.port}`);
  if (r.term && !served[r.httpsPort]?.['/term']) console.log(`${''.padEnd(14)} terminal is on but /term isn't served on :${r.httpsPort}; restart its supervisor`);
  if (!r.running) console.log(`${''.padEnd(14)} supervisor isn't running (node app/up.mjs in that folder)`);
}

const dup = (k) => rows.filter((r, i) => r[k] != null && rows.findIndex((o) => o[k] === r[k]) !== i).map((r) => `${r.name} (${k} ${r[k]})`);
const clashes = [...dup('port'), ...dup('httpsPort')];
if (clashes.length) console.log(`\nTwo agents share a value: ${clashes.join(', ')}. Give each its own.`);

const usedHttps = new Set([...rows.map((r) => r.httpsPort), ...Object.keys(served).map(Number)]);
const usedApp = new Set(rows.map((r) => r.port));
const nextHttps = HTTPS_PORTS.find((p) => !usedHttps.has(p));
let nextApp = 4321; while (usedApp.has(nextApp) || usedApp.has(nextApp - 10)) nextApp++;
console.log(nextHttps
  ? `\nNext free: app port ${nextApp}, https ${nextHttps}  ->  https://${host}${nextHttps === 443 ? '' : ':' + nextHttps}\n  PORT=${nextApp} TS_HTTPS_PORT=${nextHttps} node app/up.mjs\n  tailscale serve --bg --https=${nextHttps} ${nextApp}`
  : '\nAll three Tailscale HTTPS ports (443, 8443, 10000) are taken: that is the limit for agents on one machine.');
