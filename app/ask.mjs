// Hand one task to a fresh model instance: `node app/ask.mjs [--model M] [--effort E] [--max-usd N] [--read] [--pad F] "task"`
// One headless turn, clean context, no chat and no queue. Prints only the answer; exits 1 on failure (why on stderr).
// Uses: a cheap Haiku pass for bulk reading, an Opus second opinion, a clean-context check of Koji's own work.
// --pad shares one markdown workpad between a parent and its subagents: the pad goes in with the task (read-only),
// and this script appends the answer in a single write, so parallel runs can't clobber each other.
// The task can also come from stdin. Only Claude Code for now; pi and Codex later (headless lines: brain/router.md).
import { sync as spawnSync } from 'cross-spawn';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
// Router defaults (brain/router.md rule 0: always an explicit effort). The alias is what Claude Code gets, so each
// name always means the newest model of its family and no version lives here. Say `--model claude-opus-5-5` to pin one.
const MODELS = {
  haiku: ['haiku', 'high'],
  sonnet: ['sonnet', 'high'],
  opus: ['opus', 'medium'],
  fable: ['fable', 'low'],
};
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const USAGE = 'usage: node app/ask.mjs [--model haiku|sonnet|opus|fable|<id>] [--effort low|medium|high|xhigh|max] [--max-usd 0.25] [--read] [--pad work/<name>.md] "task"';
const die = (msg, code = 1) => { console.error(msg); process.exit(code); };

const o = { model: 'sonnet', effort: null, maxUsd: 0.25, read: false, harness: 'claude', pad: null };
const rest = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const val = () => argv[++i] ?? die(`${a} needs a value\n${USAGE}`, 2);
  if (a === '--harness') o.harness = val();
  else if (a === '--model') o.model = val();
  else if (a === '--effort') o.effort = val();
  else if (a === '--max-usd') o.maxUsd = Number(val());
  else if (a === '--read') o.read = true; // let it read files in this folder (Read, Glob, Grep); never write
  else if (a === '--pad') o.pad = val(); // shared workpad file (relative to the Koji folder)
  else if (a === '-h' || a === '--help') die(USAGE, 0);
  else rest.push(a);
}
if (o.harness !== 'claude') die(`ask: harness "${o.harness}" isn't supported yet (claude only).`, 2);
if (!(o.maxUsd > 0)) die('ask: --max-usd must be a positive number.', 2);
if (o.effort && !EFFORTS.includes(o.effort)) die(`ask: unknown effort "${o.effort}".\n${USAGE}`, 2);

const [model, defEffort] = MODELS[o.model] ?? [o.model, 'high']; // a full model id gets high unless told otherwise
const effort = o.effort ?? defEffort;
const task = (rest.join(' ') || (process.stdin.isTTY ? '' : fs.readFileSync(0, 'utf8'))).trim();
if (!task) die(USAGE, 2);

const padFile = o.pad && path.resolve(HOME, o.pad);
let padText = '';
if (padFile) {
  if (!fs.existsSync(padFile)) {
    fs.mkdirSync(path.dirname(padFile), { recursive: true });
    fs.writeFileSync(padFile, `# Workpad: ${path.basename(padFile, '.md')}\n\n## Summary\n(The parent keeps this short and current. Subagent answers are appended below.)\n`);
  }
  padText = fs.readFileSync(padFile, 'utf8');
  if (padText.length > 300_000) console.error(`ask: the workpad is ${Math.round(padText.length / 1000)} KB; trim it (over ~100K tokens, Haiku costs 5x)`);
}
const prompt = padText ? `Shared workpad (context from earlier steps; build on it, don't repeat it):\n\n${padText}\n\n---\nYour task:\n${task}` : task;

const args = [
  '-p', '--model', model, '--output-format', 'json',
  '--no-session-persistence', '--strict-mcp-config',
  '--max-budget-usd', String(o.maxUsd),
  '--system-prompt', 'You are a helpful assistant handed one self-contained task. Answer it directly and concisely.',
  ...(o.read ? ['--allowedTools', 'Read,Glob,Grep'] : ['--tools', '']),
  ...(effort ? ['--effort', effort] : []),
];
// Every ask is logged to state/runs.jsonl (job "ask"), so subagent spend shows in the app and counts toward the monthly cap.
const started = new Date();
function logRun(result, costUsd, summary) {
  const run = { id: started.toISOString().replace(/[:.]/g, '-') + '-ask', job: 'ask', trigger: 'manual', harness: 'claude', model, effort,
    caller: { job: process.env.KOJI_JOB || 'unknown', model: process.env.KOJI_MODEL || 'unknown', ...(process.env.KOJI_CHAT ? { chat: process.env.KOJI_CHAT } : {}) }, // who delegated (set by the app; 'unknown' from a plain terminal)
    started: started.toISOString(), ended: new Date().toISOString(), result, costUsd, summary: `${o.pad ? o.pad + ': ' : ''}${task.split('\n')[0].slice(0, 80)}` + (summary ? ` · ${summary}` : '') };
  try { fs.mkdirSync(path.join(HOME, 'state'), { recursive: true }); fs.appendFileSync(path.join(HOME, 'state', 'runs.jsonl'), JSON.stringify(run) + '\n'); } catch { /* logging never blocks the answer */ }
}
// The task goes in on stdin, so multi-line text and Windows .cmd shims can't mangle it.
const r = spawnSync('claude', args, { cwd: HOME, input: prompt, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 10 * 60_000 });
if (r.error) logRun('error', null, r.error.code ?? 'spawn failed');
if (r.error) die(`ask: couldn't run claude: ${r.error.code === 'ENOENT' ? 'not installed (no `claude` on PATH)' : r.error.message}`);
let d;
try { d = JSON.parse(r.stdout); } catch { die(`ask: claude exited ${r.status} with unreadable output: ${String(r.stderr || r.stdout).trim().slice(0, 300)}`); }
const cost = typeof d.total_cost_usd === 'number' ? ` · $${d.total_cost_usd.toFixed(4)}` : '';
logRun(d.is_error || d.subtype !== 'success' ? 'error' : 'success', typeof d.total_cost_usd === 'number' ? d.total_cost_usd : null, d.subtype === 'success' ? '' : String(d.subtype ?? 'error'));
if (d.is_error || d.subtype !== 'success') die(`ask: failed (${d.subtype ?? 'error'})${cost}: ${String(d.result ?? r.stderr).trim().slice(0, 300)}`);
const answer = String(d.result ?? '').trim();
process.stdout.write(answer + '\n');
if (padFile) {
  const when = new Date().toLocaleString('sv-SE', { hour12: false }).slice(0, 16);
  fs.appendFileSync(padFile, `\n## ${when} · ${model}${effort ? ' ' + effort : ''} · ${task.split('\n')[0].slice(0, 70)}\n${answer}\n`);
}
console.error(`ask: ${model}${effort ? ' ' + effort : ''}${cost}`);
