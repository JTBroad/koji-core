// Build pages/spend.html from state/runs.jsonl: yesterday's spend by job, plus daily and weekly totals.
// Usage: node app/spend.mjs   (no network, no model calls; re-run any time to refresh the page)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The user's clock: the zone saved at onboarding (state/control.json), else this machine's, else UTC.
const TZ = (() => {
  try { const z = JSON.parse(fs.readFileSync(path.join(root, 'state', 'control.json'), 'utf8')).heartbeat?.timeZone; if (z) return z; } catch {}
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
})();
const dayOf = (d) => d.toLocaleDateString('en-CA', { timeZone: TZ }); // YYYY-MM-DD

const runs = fs.readFileSync(path.join(root, 'state', 'runs.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l))
  .filter((r) => typeof r.costUsd === 'number' && r.started)
  .map((r) => ({ day: dayOf(new Date(r.started)), job: r.job, model: r.model, usd: r.costUsd }));

const now = new Date();

// Delegations (last 14 days): every app/ask.mjs run, grouped by who called it -> which model it went to.
const since = now.getTime() - 14 * 86_400_000;
const asks = fs.readFileSync(path.join(root, 'state', 'runs.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((r) => r && r.job === 'ask' && r.started && new Date(r.started).getTime() >= since);
const delegations = Object.values(asks.reduce((acc, r) => {
  const from = r.caller ? `${r.caller.job} (${r.caller.model})` : 'not recorded';
  const key = `${from}|${r.model}`;
  const d = (acc[key] ??= { from, to: r.model, count: 0, fails: 0, usd: 0 });
  d.count++; if (r.result !== 'success') d.fails++; if (typeof r.costUsd === 'number') d.usd += r.costUsd;
  return acc;
}, {})).sort((a, b) => b.count - a.count);
const today = dayOf(now);
const yesterday = dayOf(new Date(now.getTime() - 86_400_000));

// Monday on or before a YYYY-MM-DD day, as YYYY-MM-DD
const weekOf = (ymd) => {
  const d = new Date(ymd + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

const sum = (list) => list.reduce((s, r) => s + r.usd, 0);
const money = (n) => (n > 0 && n < 0.01 ? '<$0.01' : '$' + n.toFixed(2));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// yesterday by job
const yRuns = runs.filter((r) => r.day === yesterday);
const jobs = [...new Set(yRuns.map((r) => r.job))]
  .map((job) => {
    const list = yRuns.filter((r) => r.job === job);
    return { job, count: list.length, usd: sum(list) };
  })
  .sort((a, b) => b.usd - a.usd);
const yTotal = sum(yRuns);

// last 14 days, and last 8 weeks
const dayKeys = Array.from({ length: 14 }, (_, i) => dayOf(new Date(now.getTime() - (13 - i) * 86_400_000)));
const daily = dayKeys.map((k) => ({ k, usd: sum(runs.filter((r) => r.day === k)) }));
const thisWeek = weekOf(today);
const weekKeys = Array.from({ length: 8 }, (_, i) => {
  const d = new Date(thisWeek + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - (7 - i - 1) * 7);
  return d.toISOString().slice(0, 10);
});
const weekly = weekKeys.map((k) => ({ k, usd: sum(runs.filter((r) => weekOf(r.day) === k)) }));

const bars = (rows, max) => rows.map((r) => {
  const pct = max > 0 ? Math.round((r.usd / max) * 100) : 0;
  return `<div class="row"><span class="lbl">${esc(r.k)}</span><span class="bar"><i style="width:${pct}%"></i></span><span class="amt">${money(r.usd)}</span></div>`;
}).join('\n');

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Koji spend</title>
<style>
  :root { color-scheme: dark; }
  body { font: 15px/1.5 system-ui, sans-serif; background: #111; color: #e8e8e8; margin: 0; padding: 24px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 16px; margin: 28px 0 8px; color: #9ad; }
  .meta, .note { color: #888; font-size: 13px; }
  table { border-collapse: collapse; width: 100%; max-width: 640px; }
  td, th { padding: 6px 10px; border-bottom: 1px solid #2a2a2a; text-align: left; }
  td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  .row { display: grid; grid-template-columns: 96px 1fr 84px; gap: 10px; align-items: center; max-width: 640px; margin: 3px 0; }
  .bar { background: #222; height: 12px; border-radius: 3px; overflow: hidden; }
  .bar i { display: block; height: 100%; background: #4a9eff; }
  .amt { text-align: right; font-variant-numeric: tabular-nums; }
  .lbl { color: #bbb; font-variant-numeric: tabular-nums; }
</style></head>
<body>
<h1>Spend</h1>
<div class="meta">Yesterday (${esc(yesterday)}, ${esc(TZ)}): ${money(yTotal)} across ${yRuns.length} runs. Generated ${esc(now.toLocaleString('en-US', { timeZone: TZ, dateStyle: 'medium', timeStyle: 'short' }))} from state/runs.jsonl.</div>

<h2>Yesterday by job</h2>
${jobs.length ? `<table><tr><th>Job</th><th class="n">Runs</th><th class="n">Spend</th></tr>
${jobs.map((j) => `<tr><td>${esc(j.job)}</td><td class="n">${j.count}</td><td class="n">${money(j.usd)}</td></tr>`).join('\n')}
</table>` : '<div class="note">No runs with a cost yesterday.</div>'}

<h2>Last 14 days</h2>
${bars(daily, Math.max(...daily.map((r) => r.usd), 0))}

<h2>Last 8 weeks (weeks start Monday)</h2>
${bars(weekly, Math.max(...weekly.map((r) => r.usd), 0))}

<h2>Delegations, last 14 days</h2>
${delegations.length ? `<table><tr><th>Caller (its model)</th><th>To</th><th class="n">Runs</th><th class="n">Failed</th><th class="n">Spend</th></tr>
${delegations.map((d) => `<tr><td>${esc(d.from)}</td><td>${esc(d.to)}</td><td class="n">${d.count}</td><td class="n">${d.fails}</td><td class="n">${money(d.usd)}</td></tr>`).join('\n')}
</table>` : '<div class="note">No subagent (app/ask.mjs) runs in the last 14 days.</div>'}
<p class="note">"not recorded" = runs from before 2026-11-30, when the caller started being logged.</p>

<p class="note">Tokens aren't in the ledger yet, only dollars. Runs with an unknown cost are left out.</p>
</body></html>
`;

fs.writeFileSync(path.join(root, 'pages', 'spend.html'), html);
console.log(`spend: yesterday ${yesterday} ${money(yTotal)} (${yRuns.length} runs) -> pages/spend.html`);
