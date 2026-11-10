#!/usr/bin/env node
// Run a UI council: several judges score the same screenshots, side by side, and this averages them.
//   node .claude/skills/ui-council/council.mjs --prompt <file> --out <dir> [--judges opus:high,sonnet:high] [--max-usd 2]
// Each judge is one `node app/ask.mjs --read` call with the prompt on stdin. Raw answers go to <dir>/<model>.txt,
// the parsed scores to <dir>/council.json, and a markdown table to stdout. A judge that fails (no "total:" line) is
// listed as failed and left out of the average.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const arg = (name, dflt) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : dflt; };
const promptFile = arg('prompt'), out = arg('out');
const judges = arg('judges', 'opus:high,sonnet:high').split(',').map((j) => { const [model, effort = 'high'] = j.split(':'); return { model, effort }; });
const maxUsd = arg('max-usd', '2');
if (!promptFile || !out || !fs.existsSync(promptFile)) {
  console.error('usage: node .claude/skills/ui-council/council.mjs --prompt <file> --out <dir> [--judges opus:high,sonnet:high] [--max-usd 2]');
  process.exit(1);
}
fs.mkdirSync(out, { recursive: true });
const prompt = fs.readFileSync(promptFile, 'utf8');

const ask = ({ model, effort }, i) => new Promise((resolve) => {
  const name = judges.filter((j) => j.model === model).length > 1 ? `${model}-${effort}-${i + 1}` : model;
  const child = spawn(process.execPath, [path.join(ROOT, 'app/ask.mjs'), '--model', model, '--effort', effort, '--read', '--max-usd', maxUsd], { cwd: ROOT });
  let text = '', err = '';
  child.stdout.on('data', (d) => (text += d));
  child.stderr.on('data', (d) => (err += d));
  child.on('close', () => {
    fs.writeFileSync(path.join(out, `${name}.txt`), text + (err ? `\n--- stderr\n${err}` : ''));
    resolve({ model, effort, name, ...parse(text) });
  });
  child.stdin.end(prompt);
});

// "key: value" lines. Numbers become scores; fix1..3 and notes stay text.
function parse(text) {
  const scores = {}, fixes = [];
  let total = null, notes = '';
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([a-z][a-z0-9 /_-]*?)\s*:\s*(.+?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2];
    if (/^fix\d$/.test(key)) fixes.push(val);
    else if (key === 'notes') notes = val;
    else if (key === 'total' && !isNaN(parseFloat(val))) total = parseFloat(val);
    else if (/^\d+(\.\d+)?$/.test(val)) scores[key] = parseFloat(val);
  }
  return { total, scores, fixes, notes };
}

const results = await Promise.all(judges.map(ask));
const ok = results.filter((r) => r.total != null);
const avg = (xs) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
const keys = [...new Set(ok.flatMap((r) => Object.keys(r.scores)))];
const rows = keys.map((k) => {
  const xs = ok.map((r) => r.scores[k]).filter((x) => x != null);
  return { key: k, avg: avg(xs), spread: Math.max(...xs) - Math.min(...xs), each: ok.map((r) => r.scores[k] ?? '-') };
});
const total = ok.length ? avg(ok.map((r) => r.total)) : null;
const totalSpread = ok.length ? Math.max(...ok.map((r) => r.total)) - Math.min(...ok.map((r) => r.total)) : null;
const lowest = [...rows].sort((a, b) => a.avg - b.avg)[0]?.key ?? null;
fs.writeFileSync(path.join(out, 'council.json'), JSON.stringify({ at: new Date().toISOString(), judges: results, total, totalSpread, lowest, rows }, null, 2) + '\n');

console.log(`| Category | Avg | ${ok.map((r) => r.name).join(' | ')} | Spread |`);
console.log(`| --- | --- | ${ok.map(() => '---').join(' | ')} | --- |`);
for (const r of rows) console.log(`| ${r.key} | ${r.avg} | ${r.each.join(' | ')} | ${r.spread} |`);
console.log(`| **total** | **${total ?? '-'}** | ${ok.map((r) => r.total).join(' | ')} | ${totalSpread ?? '-'} |`);
console.log(`\nLowest: ${lowest ?? '-'}.`);
for (const r of ok) console.log(`\n${r.name}: ${r.fixes.map((f, i) => `${i + 1}) ${f}`).join(' ')}${r.notes ? `\n  notes: ${r.notes}` : ''}`);
for (const r of results.filter((x) => x.total == null)) console.log(`\n${r.name} failed: see ${path.join(out, `${r.name}.txt`)}`);
if (!ok.length) process.exit(1);
