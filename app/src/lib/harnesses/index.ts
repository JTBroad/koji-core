import { sync as spawnSync } from 'cross-spawn';
import { spawn as spawnChild } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeCommand, parseClaudeLine, CYCLE_TOOLS, SCAN_TOOLS } from './claude';
import { claudeUsage, type Usage } from '../usage';
import { KOJI_HOME, STATE_DIR, readJson, writeJson } from '../paths';
import { routerModels, learnModel, canonicalModel } from '../models';

// The router's models (brain/router.md) come from lib/models.ts and follow Claude Code's own latest.
// Codex runs OpenAI models, so it uses whatever its own config picks.

// Harness adapters: one per CLI. Each builds the command for one run (a chat turn or a cycle)
// and turns the harness's JSON output into: streamed text (delta), activity lines, and the final reply.
// Which ones the user can pick is a setting (control.harnesses); Claude Code is on by default.

export type HarnessId = 'claude' | 'copilot' | 'pi' | 'codex' | 'agy' | 'grok' | 'opencode';
export const HARNESS_IDS: HarnessId[] = ['claude', 'copilot', 'pi', 'codex', 'agy', 'grok', 'opencode'];

/** Fallback only, used until the live list below has been read once (v1.0.89). */
const COPILOT_FALLBACK = [
  'claude-fable-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-4.8', 'claude-haiku-4.5',
  'gpt-6.1-sol', 'gpt-6-sol', 'gpt-6-luna', 'gpt-6-astra',
  'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.3-codex',
  'gemini-3.8-flash', 'grok-4.7', 'grok-4.6', 'kimi-k3', 'mai-code-1.1-flash',
];

/**
 * Copilot's live model list, straight from the CLI: `copilot --acp` answers `session/new` with the models this
 * account can use. Cached in state/copilot-models.json; re-read once per app start and every 6 hours, so a
 * Copilot update or a new model shows up without editing this file. (`copilot help config` lists models too,
 * but that list is baked into the build and lags the server.)
 */
const COPILOT_CACHE = path.join(STATE_DIR, 'copilot-models.json');
const COPILOT_TTL = 6 * 3600_000;
let copilotLive = readJson<{ at: number; models: string[] } | null>(COPILOT_CACHE, null);
let copilotFetching = false;
let copilotFetchedThisRun = false;

function refreshCopilotModels() {
  if (copilotFetching || (copilotFetchedThisRun && copilotLive && Date.now() - copilotLive.at < COPILOT_TTL)) return;
  copilotFetching = copilotFetchedThisRun = true;
  const t = spawnTarget('copilot', ['--acp', '--stdio', '--no-auto-update']);
  let p: ReturnType<typeof spawnChild>;
  try { p = spawnChild(t.cmd, t.args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { copilotFetching = false; return; }
  const done = () => { clearTimeout(timer); copilotFetching = false; p.kill(); };
  const timer = setTimeout(done, 60_000);
  const send = (id: number, method: string, params: unknown) => p.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  let buf = '';
  p.on('error', done);
  p.stdout?.on('data', (d) => {
    buf += d;
    for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
      const m = json(buf.slice(0, i));
      if (m?.id === 1) send(2, 'session/new', { cwd: os.tmpdir(), mcpServers: [] });
      if (m?.id === 2) {
        const ids = (m.result?.models?.availableModels ?? [])
          .filter((x: any) => x?.modelId && x.modelId !== 'auto' && x._meta?.copilotEnablement !== 'disabled')
          .map((x: any) => String(x.modelId));
        if (ids.length) { copilotLive = { at: Date.now(), models: ids }; try { writeJson(COPILOT_CACHE, copilotLive); } catch {} }
        return done();
      }
    }
  });
  send(1, 'initialize', { protocolVersion: 1, clientCapabilities: {} });
}

/** Router models first (dashed ids), then the rest of Copilot's live list in its own dotted ids. */
function copilotModels(): string[] {
  refreshCopilotModels();
  const router = new Set(routerModels().map((m) => m.replace(/-(\d+)-(\d+)$/, '-$1.$2')));
  const rest = (copilotLive?.models ?? COPILOT_FALLBACK).filter((m) => !router.has(m));
  return [...routerModels(), ...rest];
}

/** Copilot errors out on effort some models don't take (checked on v1.0.89): haiku-4.5 takes none, kimi-k3 has no "medium". */
function copilotEffort(model: string, effort: string | null): string | null {
  if (!effort || model === 'claude-haiku-4.5') return null;
  if (model === 'kimi-k3' && effort === 'medium') return 'high';
  return effort;
}

export interface RunSpec {
  prompt: string;
  model: string;
  effort: string | null;
  tools: 'none' | 'cycle' | 'scan'; // none: answer only · cycle: files + git · scan: cycle + web lookups (chat uses scan)
  maxUsd: number | null; // only Claude Code can enforce this; the others are bounded by the time limit
  systemPrompt?: string; // replaces the default system prompt where the harness allows it, else goes before the prompt
  addDirs?: string[];
  cwd?: string; // the folder the run starts in, when it's not Koji's own (a workspace-folder chat)
  session?: { id: string; first: boolean; forkFrom?: string }; // chat: keep the conversation (later turns resume `id`). forkFrom: turn one copies that session (side chat)
}

export interface Parsed {
  delta?: string;
  line?: string;
  done?: { ok: boolean; costUsd: number | null; text: string; sessionId?: string; ctx?: number; retry?: string }; // ctx: tokens the model read this turn (Claude chats only). retry: resume the session with this prompt (the turn ended on a denied tool)
  base?: number; // the session's running cost before this reply, when the harness says it (Claude, see opening result below)
  bg?: string[]; // background tasks still running, when the harness lists them (Claude chats): each one's description
  usage?: Usage; // a fresh subscription-usage reading (Claude Code reports one every run)
  limit?: { resetsAt: string | null }; // the harness says it is out of usage (and when it comes back, if known)
}

/** Text a harness prints when a run stops on a usage or rate limit (used when it gives no structured signal). */
export const LIMIT_TEXT = /hit your (?:usage )?limit|usage limit|rate.?limit|quota (?:exceeded|exhausted)|exceeded your (?:\w+ )?quota|too many requests/i;

/** What a harness can do. The UI shows these as badges, and code checks them instead of harness names. */
export interface Caps {
  dollarCap: boolean; // enforces a per-run $ limit itself (the others are bounded by the time limit)
  allowlist: boolean; // only allowlisted commands run (otherwise: full tools, or a sandbox)
  web: boolean; // can look things up on the web
  resume: boolean; // a chat continues the same harness session across messages
  images: boolean; // reads attached photos natively (the others get only the file path in the prompt)
  limits: 'run' | 'poll' | null; // subscription usage: comes with every run, is read separately, or isn't tracked
  fork: boolean; // a new session can start as a copy of another (side chats); the original isn't touched
}

interface Adapter {
  label: string;
  note: string; // shown in the UI: what the badges don't say
  caps: Caps;
  cmd: string;
  models: string[];
  quietStderr?: RegExp; // harmless stderr: not logged, never shown as why a run failed
  command(r: RunSpec): string[];
  before?(r: RunSpec): void; // called right before a run starts (OpenCode: wake the local model server)
  check?: string; // the program that must be installed, when `cmd` is only our wrapper around it
  parse(raw: string, st: Record<string, any>): Parsed; // st lives for one run; st.chat is set for chat turns
}

const short = (s: unknown, n = 100) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const json = (raw: string) => { try { return JSON.parse(raw); } catch { return null; } };
const withSystem = (r: RunSpec) => (r.systemPrompt ? `${r.systemPrompt}\n\n${r.prompt}` : r.prompt);

const claude: Adapter = {
  label: 'Claude Code',
  note: 'Allowed: files, search, git add/commit/log, web lookups.',
  caps: { dollarCap: true, allowlist: true, web: true, resume: true, images: true, limits: 'run', fork: true },
  cmd: 'claude',
  get models() { return routerModels(); },
  command: (r) =>
    claudeCommand({
      prompt: r.prompt, model: r.model, effort: r.effort, maxUsd: r.maxUsd, systemPrompt: r.systemPrompt, addDirs: r.addDirs,
      allowedTools: r.tools === 'cycle' ? CYCLE_TOOLS : r.tools === 'scan' ? SCAN_TOOLS : [], noTools: r.tools === 'none', cwd: r.cwd,
      ...(r.session ? { partial: true, ...(r.session.first ? { sessionId: r.session.id, forkFrom: r.session.forkFrom } : { resume: r.session.id }) } : {}),
    }).args,
  parse(raw, st) {
    if (raw.includes('"subtype":"init"')) learnModel(json(raw)?.model); // the alias became this model: keep the list current
    if (raw.includes('"rate_limit_event"')) {
      const info = json(raw)?.rate_limit_info;
      const usage = claudeUsage(info);
      const resets = typeof info?.resetsAt === 'number' ? new Date(info.resetsAt * 1000).toISOString() : null;
      return { ...(usage ? { usage } : {}), ...(info?.status === 'rejected' ? { limit: { resetsAt: resets } } : {}) };
    }
    if (!st.chat) {
      const p = parseClaudeLine(raw);
      return { line: p.line, done: p.done && { ok: p.done.ok, costUsd: p.done.costUsd, text: p.done.text } };
    }
    // Chat: text streams as deltas, so only tool calls become activity lines.
    const d = json(raw);
    if (!d) return {};
    if (d.type === 'stream_event' && d.event?.type === 'content_block_delta' && d.event.delta?.type === 'text_delta') return { delta: d.event.delta.text };
    if (d.type === 'assistant') {
      const u = d.message?.usage; // the last call of the turn reads the whole conversation: that is the size a cold cache would re-read
      if (u) st.ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      const tools = (d.message?.content ?? []).filter((c: any) => c.type === 'tool_use')
        .map((c: any) => `→ ${c.name}${c.input?.file_path || c.input?.command || c.input?.pattern ? ': ' + short(c.input.file_path ?? c.input.command ?? c.input.pattern) : ''}`);
      return tools.length ? { line: tools.join('  ') } : {};
    }
    if (d.type === 'system' && d.subtype === 'background_tasks_changed') return { bg: (d.tasks ?? []).map((t: any) => short(t.description || t.task_id, 80)) };
    // Opening result: a resumed session whose background job was stopped first reports that, as an empty result with no
    // turns, and only then answers. Taken as the answer, it cut the real one off after a minute (12-26, three replies lost).
    if (d.type === 'result' && d.origin?.kind === 'task-notification' && d.num_turns === 0 && d.subtype === 'success' && !d.is_error && !d.result)
      return typeof d.total_cost_usd === 'number' ? { base: d.total_cost_usd } : {};
    if (d.type === 'result') return { done: { ok: d.subtype === 'success' && !d.is_error, costUsd: typeof d.total_cost_usd === 'number' ? d.total_cost_usd : null, text: String(d.result ?? ''), ...(st.ctx ? { ctx: st.ctx } : {}) } };
    return {};
  },
};

// Copilot reports spend as `totalNanoAiu` (billionths of a GitHub AI Credit; 1 credit = $0.01), cumulative for the
// whole session across resumes. A chat turn costs the difference from where the session stood before it started.
const AI_CREDIT_USD = 0.01;
const copilotBase = new Map<string, number | null>();

/** The session's cumulative nano-AIU at its last shutdown, or null if the session or number can't be read. */
function copilotSessionNano(id: string): number | null {
  try {
    const f = path.join(os.homedir(), '.copilot', 'session-state', id, 'events.jsonl');
    const size = fs.statSync(f).size;
    const len = Math.min(size, 262144);
    const fd = fs.openSync(f, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const all = [...buf.toString('utf8').matchAll(/"type":"session\.shutdown","data":\{[^}]*?"totalNanoAiu":(\d+)/g)];
    return all.length ? Number(all[all.length - 1][1]) : 0;
  } catch { return null; }
}

// GitHub Copilot CLI: `--output-format json` event stream. Runs on the Copilot subscription; the cost shown is
// estimated from AI credits (see above). Loads AGENTS.md and .claude/skills on its own.
// Model IDs use dots: claude-sonnet-5-5 → claude-sonnet-5.5 (the extra Copilot-only ids are already dotted).
const COPILOT_SHELL = ['git add', 'git commit', 'git log', 'git status', 'git diff', 'git rm', 'ls', 'date', 'grep'];
/** Browser use is for chats only: a heartbeat or cycle has nobody watching the browser's approval prompts. */
const browser = (r: RunSpec) => !!r.session && r.tools !== 'none';
/** The skill folder of Copilot CLI's built-in browser-use plugin, in the newest installed package that has it, or null.
 * The `browser-use` skill reads GitHub's own instructions from here (they're licensed with the CLI, so Koji doesn't copy them).
 * Packages live in %LOCALAPPDATA%\copilot\pkg on Windows, else $XDG_STATE_HOME/.copilot/pkg or ~/.copilot/pkg. */
export function copilotBrowserSkillDir(): string | null {
  const root = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'copilot', 'pkg')
    : path.join(process.env.XDG_STATE_HOME || os.homedir(), '.copilot', 'pkg');
  const ver = (v: string) => v.split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const newer = (a: string, b: string) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0); return 0; };
  let best: { v: string; dir: string } | null = null;
  try {
    for (const plat of fs.readdirSync(root)) {
      let vers: string[] = [];
      try { vers = fs.readdirSync(path.join(root, plat)); } catch { continue; }
      for (const v of vers) {
        const dir = path.join(root, plat, v, 'plugins', 'browser-use', 'skills', 'browser-use');
        if (fs.existsSync(path.join(dir, 'SKILL.md')) && (!best || newer(v, best.v) > 0)) best = { v, dir };
      }
    }
  } catch { return null; }
  return best?.dir ?? null;
}
const copilot: Adapter = {
  label: 'Copilot CLI',
  note: 'Copilot subscription. Cost is estimated from AI credits (1 credit = $0.01). Allowed: files, search, git add/commit/log, web lookups.',
  caps: { dollarCap: false, allowlist: true, web: true, resume: true, images: false, limits: 'poll', fork: false }, // no fork flag: --session-id would write into the main session
  cmd: 'copilot',
  get models() { return copilotModels(); },
  command: (r) => {
    if (r.session) copilotBase.set(r.session.id, r.session.first ? 0 : copilotSessionNano(r.session.id));
    const model = canonicalModel(r.model).replace(/-(\d+)-(\d+)$/, '-$1.$2');
    const effort = copilotEffort(model, r.effort);
    return [
      '-p', withSystem(r), '--output-format', 'json', '--model', model,
      ...(r.session ? ['--session-id', r.session.id] : []), // same flag creates the session on turn one and resumes it after
      ...(effort ? ['--effort', effort] : []),
      '--no-ask-user', '--no-auto-update',
      // Chats keep Copilot's built-in browser-use server (--disable-builtin-mcps would drop it too); only the GitHub ones go.
      ...(browser(r) ? ['--disable-mcp-server', 'github-mcp-server', '--disable-mcp-server', 'githubiq'] : ['--disable-builtin-mcps']),
      // Copilot can't hide its read tools; with none, it gets no write/shell permission and no Koji files.
      ...(r.tools === 'none' ? ['--no-custom-instructions']
        : ['--allow-tool=write', ...COPILOT_SHELL.map((c) => `--allow-tool=shell(${c})`), ...(r.tools === 'scan' ? ['--allow-all-urls'] : []),
          ...(browser(r) ? ['--allow-tool=browser-use'] : [])]), // without it, every browser call past list_browser is denied
      ...(r.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
      // Lets the chat read the plugin's own skill files (the browser-use skill points there).
      ...((d) => (browser(r) && d ? ['--add-dir', d] : []))(copilotBrowserSkillDir()),
    ];
  },
  parse(raw, st) {
    const d = json(raw);
    if (!d) return {};
    if (d.type === 'assistant.message_delta') return st.chat ? { delta: d.data?.deltaContent ?? '' } : {};
    if (d.type === 'session.usage_checkpoint' && typeof d.data?.totalNanoAiu === 'number') st.nano = d.data.totalNanoAiu;
    // Out of premium requests: a 402 with errorType "quota" (e.g. "You have exceeded your monthly quota").
    if (d.type === 'session.error' && (d.data?.errorType === 'quota' || d.data?.errorCode === 'quota_exceeded' || d.data?.statusCode === 402)) {
      return { line: short(`Copilot: ${d.data?.message ?? 'quota exceeded'}`, 200), limit: { resetsAt: null } };
    }
    if (d.type === 'assistant.message' && d.data?.content) {
      st.text = d.data.content; // the result event carries no text
      if (!st.chat) return { line: short(d.data.content, 160) };
    }
    if (d.type === 'tool.execution_start') {
      const a = d.data?.arguments ?? {};
      const what = a.path ?? a.command ?? a.pattern ?? a.url ?? '';
      return { line: `→ ${d.data?.toolName}${what ? ': ' + short(what) : ''}` };
    }
    if (d.type === 'result') {
      const n = d.usage?.premiumRequests;
      const base = copilotBase.has(d.sessionId) ? copilotBase.get(d.sessionId) : 0;
      copilotBase.delete(d.sessionId);
      const costUsd = typeof st.nano === 'number' && base != null ? Math.max(0, st.nano - base) / 1e9 * AI_CREDIT_USD : null;
      const line = costUsd != null ? `${(costUsd / AI_CREDIT_USD).toFixed(1)} AI credits${n != null ? ` · premium requests: ${n}` : ''}` : n != null ? `premium requests: ${n}` : undefined;
      return { line, done: { ok: d.exitCode === 0 && !!st.text, costUsd, text: st.text ?? '' } };
    }
    return {};
  },
};

// pi: `--mode json` event stream. Untested here until pi is logged in to Anthropic.
const PI_THINKING: Record<string, string> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'xhigh' };
const pi: Adapter = {
  label: 'pi',
  note: 'Pay per use on an API key. Needs `pi` logged in to Anthropic.',
  caps: { dollarCap: false, allowlist: false, web: false, resume: true, images: false, limits: null, fork: false }, // pi has --fork, but untested with --session-id: off until it is,
  cmd: 'pi',
  get models() { return routerModels(); },
  quietStderr: /No project session found with id/, // turn one: --session-id creates the session
  command: (r) => [
    '-p', '--mode', 'json', '--model', `anthropic/${canonicalModel(r.model)}`,
    ...(r.session ? ['--session-id', r.session.id] : ['--no-session']),
    ...(r.effort && PI_THINKING[r.effort] ? ['--thinking', PI_THINKING[r.effort]] : []),
    ...(r.tools === 'none' ? ['--no-tools'] : []),
    ...(r.systemPrompt ? ['--system-prompt', r.systemPrompt] : []),
    r.prompt,
  ],
  parse(raw, st) {
    const d = json(raw);
    if (!d) return {};
    if (d.type === 'message_update' && d.assistantMessageEvent?.type === 'text_delta') return st.chat ? { delta: d.assistantMessageEvent.delta } : {};
    if (d.type === 'tool_execution_start') return { line: `→ ${d.toolName}${d.args?.path || d.args?.command ? ': ' + short(d.args.path ?? d.args.command) : ''}` };
    if (d.type === 'agent_end') {
      if (d.willRetry) return { line: 'pi hit a retryable error and is trying again' }; // 429/overload: pi runs again and sends another agent_end
      const assistant = (d.messages ?? []).filter((m: any) => m.role === 'assistant');
      const last = assistant[assistant.length - 1];
      const text = (last?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
      const cost = assistant.reduce((s: number, m: any) => s + (m.usage?.cost?.total ?? 0), 0);
      return { done: { ok: !!last && last.stopReason !== 'error', costUsd: cost || null, text } };
    }
    return {};
  },
};

// Codex CLI: `codex exec --json` event stream. Written from the docs, untested until Codex is installed.
// Runs OpenAI models; "default" leaves the model to Codex's own config. Codex picks its own session
// id (thread_id), so the app stores it after turn one and resumes with `exec resume <id>`.
const CODEX_EFFORT: Record<string, string> = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'xhigh' };
const codex: Adapter = {
  label: 'Codex',
  note: 'OpenAI models via your Codex login (model: Codex default). Sandboxed to this folder.',
  caps: { dollarCap: false, allowlist: false, web: false, resume: true, images: false, limits: 'poll', fork: false }, // exec resume has no fork
  cmd: 'codex',
  models: ['default'],
  command: (r) => [
    'exec', '--json', '--skip-git-repo-check', '--sandbox', r.tools === 'none' ? 'read-only' : 'workspace-write',
    ...(r.model !== 'default' ? ['-m', r.model] : []),
    ...(r.effort && CODEX_EFFORT[r.effort] ? ['-c', `model_reasoning_effort=${CODEX_EFFORT[r.effort]}`] : []),
    ...(r.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
    ...(!r.session ? ['--ephemeral'] : r.session.first ? [] : ['resume', r.session.id]),
    withSystem(r),
  ],
  parse(raw, st) {
    const d = json(raw);
    if (!d) return {};
    if (d.type === 'thread.started') st.thread = d.thread_id;
    const it = d.item ?? {};
    if (d.type === 'item.started' && it.type === 'command_execution') return { line: `→ shell: ${short(it.command)}` };
    if (d.type === 'item.completed' && it.type === 'file_change') return { line: `→ edit: ${short((it.changes ?? []).map((c: any) => c.path).join(', '))}` };
    if (d.type === 'item.completed' && it.type === 'agent_message' && it.text) {
      st.text = it.text;
      return st.chat ? { delta: (st.sent ? '\n\n' : '') + (st.sent = it.text) } : { line: short(it.text, 160) }; // no token streaming: one delta per message
    }
    if (d.type === 'error') return { line: `error: ${short(d.message, 200)}` };
    if (d.type === 'turn.failed') return { done: { ok: false, costUsd: null, text: String(d.error?.message ?? 'turn failed'), sessionId: st.thread } };
    if (d.type === 'turn.completed') return { done: { ok: !!st.text, costUsd: null, text: st.text ?? '', sessionId: st.thread } };
    return {};
  },
};

// Antigravity CLI (`agy`, Google): `-p --output-format stream-json`. Checked on agy 1.5.18. Runs on your Google
// login; reports tokens, not dollars. Loads AGENTS.md and .agents/skills on its own. Like Codex it picks its own
// session id (conversation_id), so the app stores it after turn one and resumes with `--conversation <id>`.
// Tools: since agy 1.5.19 even workspace file writes need `write_file(...)` in `permissions.allow`. A shell command or URL
// not in the allow list is denied in print mode and the turn ends there, so the app resumes it with a nudge (see retry).
// Deny beats allow, so tools 'none' denies everything that writes or reaches out. (`--mode auto`, agy's sandboxed shell,
// needs Windows 11 24H2+, so it isn't used.)
// The Windows installer doesn't put agy on PATH, so use its default install spot when it's there.
const AGY_WIN = path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe');
const AGY_CMD = process.platform === 'win32' && process.env.LOCALAPPDATA && fs.existsSync(AGY_WIN) ? AGY_WIN : 'agy';
// Windows shells need regex grants (a plain prefix needs an exact match there); this form works on every OS.
// Rules match the whole command line. Unquoted, ARGS bars ; & | ` $ < > ( ) and newlines so a granted command can't
// chain, redirect or run a subcommand (PowerShell runs "(...)" in an argument). Quoted text may hold those, since both
// sh and PowerShell take them literally there: '...' anything but ', "..." anything but " $ ` (which still expand).
// PowerShell also reads curly quotes (‘ ’ ‚ ‛ “ ” „) as quotes, so they're barred everywhere to keep both readings in step.
// So rg -i "alpha|beta" memory/ works. (Checked on agy 1.5.18: "Get-ChildItem x; date" is denied by a rule built this way.)
// On Windows agy runs PowerShell, so the read-only PowerShell names are granted next to their Unix ones.
const AGY_ARGS = '( ([^;&|`$<>()"\'‘’‚‛“”„\\r\\n]|"[^"`$‘’‚‛“”„\\r\\n]*"|\'[^\'‘’‚‛“”„\\r\\n]*\')*)?';
const AGY_READ = ['ls', 'dir', 'cat', 'type', 'date', 'grep', 'rg', 'pwd', 'Get-ChildItem', 'Get-Content', 'Get-Item', 'Get-Date', 'Get-Location', 'Test-Path', 'Select-String'];
const AGY_ALLOW = [
  `command(regex:git (add|commit|log|status|diff|rm|show)${AGY_ARGS})`,
  `command(regex:(${AGY_READ.join('|')})${AGY_ARGS})`,
  `command(regex:node app/(ask|up|new-chat)\\.mjs${AGY_ARGS})`,
];
// Chats (tools 'scan') may also save a file from the web into downloads/, in exactly this form and nothing else
// (no upload flags, no other folder).
const AGY_FETCH = 'command(regex:curl(\\.exe)? -s?L -o "?downloads[/\\\\][^ ";&|`$<>]+"? "?https?://[^ ";&|`$<>]+"?)';
const AGY_GUIDE = (scan: boolean) => [
  'Antigravity note: a shell command that is not on the allowed list is denied, and a denied command ends your turn.',
  `Allowed commands, one per call, with no ; & | \` $ < > ( ) outside quotes (inside '...' they are fine, e.g. rg -i 'a|b' memory/): git add/commit/log/status/diff/rm/show, ${AGY_READ.join(', ')}, node app/ask.mjs, node app/up.mjs, node app/new-chat.mjs.`,
  ...(scan ? ['To save a file from the web: curl -L -o downloads/<name> <url> (exactly that form).'] : []),
  'For anything else, use your file tools (view, write, search) instead of the shell.',
].join('\n');
const AGY_DENY_ALL = ['write_file(*)', 'command(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'];
const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** agy's live models (`agy models`: "<id>\t<label>" lines). Ids end in an effort ("-high"); the app shows the base
 *  model and passes --effort (a suffixed id plus --effort is an error). Cached like Copilot's list. */
const AGY_CACHE = path.join(STATE_DIR, 'agy-models.json');
const AGY_FALLBACK: Record<string, string[]> = {
  'gemini-4-hydrogen': ['low', 'medium', 'high', 'xhigh'], 'gemini-3.8-flash': ['low', 'medium', 'high'],
  'claude-opus-4-6-thinking': [], 'claude-sonnet-4-6': [], 'gpt-oss-120b': ['medium'],
};
let agyLive = readJson<{ at: number; models: Record<string, string[]> } | null>(AGY_CACHE, null);
let agyFetching = false;
let agyFetchedThisRun = false;
function refreshAgyModels() {
  if (agyFetching || (agyFetchedThisRun && agyLive && Date.now() - agyLive.at < COPILOT_TTL)) return;
  agyFetching = agyFetchedThisRun = true;
  let p: ReturnType<typeof spawnChild>;
  try { p = spawnChild(AGY_CMD, ['models'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { agyFetching = false; return; }
  let out = '';
  const timer = setTimeout(() => p.kill(), 60_000);
  p.on('error', () => { clearTimeout(timer); agyFetching = false; });
  p.stdout?.on('data', (d) => { out += d; });
  p.on('close', () => {
    clearTimeout(timer);
    agyFetching = false;
    const models: Record<string, string[]> = {};
    for (const line of out.split('\n')) {
      const id = line.split('\t')[0]?.trim();
      if (!id || !line.includes('\t')) continue;
      const m = id.match(/^(.+)-(low|medium|high|xhigh|max)$/);
      const base = m ? m[1] : id;
      (models[base] ??= []).push(...(m ? [m[2]] : []));
    }
    if (Object.keys(models).length) { agyLive = { at: Date.now(), models }; try { writeJson(AGY_CACHE, agyLive); } catch {} }
  });
}
const agyTable = () => { refreshAgyModels(); return agyLive?.models ?? AGY_FALLBACK; };

/** The effort to pass: the one asked for if the model has it, else the nearest it has; none if it takes none. */
function agyEffort(model: string, effort: string | null): string | null {
  const has = agyTable()[model] ?? [];
  if (!effort || !has.length) return null;
  if (has.includes(effort)) return effort;
  const want = AGY_EFFORTS.indexOf(effort);
  return [...has].sort((a, b) => Math.abs(AGY_EFFORTS.indexOf(a) - want) - Math.abs(AGY_EFFORTS.indexOf(b) - want))[0];
}

const agy: Adapter = {
  label: 'Antigravity',
  note: 'Google login (Gemini and a few other models). Shows tokens, not cost. Allowed: files, search, read-only shell, git add/commit/log, web lookups, saving a download.',
  caps: { dollarCap: false, allowlist: true, web: true, resume: true, images: false, limits: 'poll', fork: false },
  cmd: AGY_CMD,
  get models() { return Object.keys(agyTable()); },
  command: (r) => {
    const effort = agyEffort(r.model, r.effort);
    const perms = r.tools === 'none' ? { deny: AGY_DENY_ALL }
      : { allow: ['write_file(*)', ...AGY_ALLOW, ...(r.tools === 'scan' ? ['read_url(*)', AGY_FETCH] : [])], deny: ['execute_url(*)', 'mcp(*)'] };
    // Tell it what the shell allows up front: a guess that gets denied ends the turn with nothing said.
    const prompt = r.tools === 'none' ? withSystem(r) : withSystem({ ...r, systemPrompt: [r.systemPrompt, AGY_GUIDE(r.tools === 'scan')].filter(Boolean).join('\n\n') });
    return [
      '-p', prompt, '--output-format', 'stream-json', '--model', r.model,
      ...(effort ? ['--effort', effort] : []),
      '--settings', JSON.stringify({ permissions: perms }),
      ...(r.session && !r.session.first ? ['--conversation', r.session.id] : []),
      ...(r.addDirs ?? []).flatMap((d) => ['--add-dir', d]),
    ];
  },
  parse(raw, st) {
    const d = json(raw);
    if (!d) return {};
    if (d.event === 'init') st.conv = d.conversation_id;
    const s = d.step_update;
    if (d.event === 'step_update' && s) {
      if (s.step_type === 'agent_response' && s.text_delta) {
        // Each reply step is its own message (text between tool calls): keep a blank line between them.
        const delta = (st.text?.trim() && st.step !== s.step_index ? '\n\n' : '') + s.text_delta;
        st.step = s.step_index;
        st.text = (st.text ?? '') + delta;
        return st.chat ? { delta } : {};
      }
      if ((s.step_type === 'agent_response' && s.text_delta?.trim()) || (s.step_type === 'tool' && s.state === 'DONE')) st.deniedLast = false;
      if (s.step_type === 'tool' && s.state === 'ACTIVE' && s.tool_name && s.tool_name !== 'update_steps') {
        const a = s.tool_info?.parameters ?? {};
        const what = a.Path ?? a.CommandLine ?? a.Query ?? a.Url ?? a.Pattern ?? '';
        return { line: `→ ${s.tool_name}${what ? ': ' + short(what) : ''}` };
      }
      if (s.state === 'ERROR' && /permission check failed/.test(s.tool_info?.error?.message ?? '')) { st.deniedCmd = s.tool_info?.parameters?.CommandLine ?? s.tool_name; st.deniedLast = true; }
      if (s.state === 'ERROR') return { line: `error: ${short(s.tool_info?.error?.message ?? s.error ?? 'step failed', 200)}` };
      return {};
    }
    if (d.event === 'result') {
      const res = d.result ?? {};
      // response is the last message only: a chat keeps everything it streamed, a cycle keeps the final answer.
      let text = String((st.chat ? st.text : res.response) || res.response || st.text || '').trim();
      const u = res.usage;
      const denied = (res.denied_actions ?? []).map((x: any) => x.display_name ?? x.action).join(', ');
      // A denied command ends agy's turn, often before it says anything. Say why instead of failing blank.
      if (!text && denied) text = `Antigravity stopped: it tried to run ${st.deniedCmd ? '`' + short(st.deniedCmd, 200) + '`' : 'a command'}, which isn't on its allowed list. Say "try again" and it will pick another way, or use Claude Code for this one.`;
      // The turn ended on a denial: ask the engine to resume it once more with a pointer to what is allowed.
      const what = st.deniedCmd ? '`' + short(st.deniedCmd, 200) + '`' : 'a tool';
      const retry = denied && st.deniedLast ? `The app denied ${what}: it is not on the allowed list. Don't try it again or work around it with another shell command. Use your file tools (view, write, edit, search) or an allowed command from the note, and finish the task you were given.` : undefined;
      st.deniedLast = false;
      const line = [u ? `${u.total_tokens ?? 0} tokens` : '', denied ? `denied: ${denied}` : '', res.error ? `error: ${short(res.error, 200)}` : ''].filter(Boolean).join(' · ') || undefined;
      const done = { ok: res.status === 'SUCCESS' && !!text, costUsd: null, text, sessionId: res.conversation_id || st.conv, retry };
      // Out of quota (seen 2026-12-19): "Individual quota reached. ... Resets in 136h24m44s." Report it as a limit with its reset time.
      if (/quota/i.test(res.error ?? '')) {
        const m = /resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i.exec(res.error);
        const secs = m && m[0].length > 10 ? (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + (+(m[3] ?? 0)) : 0;
        return { line, done, limit: { resetsAt: secs ? new Date(Date.now() + secs * 1000).toISOString() : null } };
      }
      if (!st.chat && text) return { line: short(text, 160), done };
      return { line, done };
    }
    return {};
  },
};

// Grok Build CLI (`grok`, xAI): `-p --output-format streaming-messages-json`, Claude Code's stream shape. Checked on
// grok 1.0.97. Koji picks the session id (`-s <uuid>` on turn one, `-r <uuid>` after; a side chat forks with
// `-r <main> --fork-session -s <new>`). `--trust` lets it load AGENTS.md and the project skills (without it, an
// untrusted folder loads neither). `--no-memory`: Koji keeps its own memory.
// Tools: grok imports `defaultMode` from ~/.claude/settings.json and it beats `--permission-mode` (seen with "auto"),
// so a strict allowlist mode isn't reliable. Auto mode is asked for outright instead, the same on every machine:
// the --allow rules run without asking (a chained command must match on every segment), --deny rules never run,
// and grok's own safety check judges the rest. A denied call doesn't end the turn; the model is told and goes on.
// tools 'none' removes every tool but reading (--tools is a hard filter, whatever the mode).
// The Windows and macOS/Linux installers put grok in ~/.grok/bin, not always on PATH.
const GROK_HOME_BIN = path.join(os.homedir(), '.grok', 'bin', process.platform === 'win32' ? 'grok.exe' : 'grok');
const GROK_CMD = fs.existsSync(GROK_HOME_BIN) ? GROK_HOME_BIN : 'grok';
const GROK_ALLOW = [
  'Edit', 'Write',
  ...['git add', 'git commit', 'git log', 'git status', 'git diff', 'git rm', 'git show', 'ls', 'date', 'grep', 'rg',
    'node app/ask.mjs', 'node app/up.mjs', 'node app/new-chat.mjs'].map((c) => `Bash(${c}:*)`),
];
const GROK_DENY = ['git push', 'git reset --hard', 'git clean', 'rm -r', 'rm -fr', 'Remove-Item'].map((c) => `Bash(${c}:*)`);
const GROK_FALLBACK: Record<string, string[]> = {
  'grok-4.7': ['low', 'medium', 'high', 'xhigh'], 'grok-4.7-build-fast': ['low', 'medium', 'high', 'xhigh'],
  'grok-4.6': ['low', 'medium', 'high', 'xhigh'], 'grok-4.5': ['low', 'medium', 'high'],
};
/** grok keeps its live model list in ~/.grok/models_cache.json (refreshed by grok itself): model id → effort ids. */
function grokTable(): Record<string, string[]> {
  const m = readJson<{ models?: Record<string, { info?: { hidden?: boolean; reasoning_efforts?: { id: string }[] } }> } | null>(path.join(os.homedir(), '.grok', 'models_cache.json'), null)?.models;
  const live = Object.fromEntries(Object.entries(m ?? {}).filter(([, v]) => !v.info?.hidden).map(([k, v]) => [k, (v.info?.reasoning_efforts ?? []).map((e) => e.id)]));
  return Object.keys(live).length ? live : GROK_FALLBACK;
}
const grokEffort = (model: string, effort: string | null): string | null => {
  const has = grokTable()[model] ?? [];
  if (!effort || !has.length) return null;
  if (has.includes(effort)) return effort;
  const want = AGY_EFFORTS.indexOf(effort);
  return [...has].sort((a, b) => Math.abs(AGY_EFFORTS.indexOf(a) - want) - Math.abs(AGY_EFFORTS.indexOf(b) - want))[0];
};

const grok: Adapter = {
  label: 'Grok',
  note: 'Grok login (xAI). Cost is list price; on a Grok plan it isn\'t billed. Koji\'s allowlist runs freely, push and deletes are denied, and Grok\'s safety check judges the rest.',
  caps: { dollarCap: false, allowlist: false, web: true, resume: true, images: false, limits: 'poll', fork: true },
  cmd: GROK_CMD,
  get models() { return Object.keys(grokTable()); },
  quietStderr: /sandbox could not be applied|^warning: /i,
  command: (r) => {
    const effort = grokEffort(r.model, r.effort);
    const s = r.session;
    return [
      '--output-format', 'streaming-messages-json', '-m', r.model, '--trust', '--no-memory', '--no-auto-update',
      ...(effort ? ['--effort', effort] : []),
      ...(s ? ['--include-partial-messages'] : []),
      ...(!s ? [] : !s.first ? ['-r', s.id] : s.forkFrom ? ['-r', s.forkFrom, '--fork-session', '-s', s.id] : ['-s', s.id]),
      ...(r.tools === 'none' ? ['--tools', 'read_file,grep,list_dir', '--disable-web-search', '--no-subagents']
        : ['--permission-mode', 'auto', ...GROK_ALLOW.flatMap((a) => ['--allow', a]), ...GROK_DENY.flatMap((d) => ['--deny', d]),
          ...(r.tools === 'cycle' ? ['--disable-web-search'] : [])]),
      ...(r.systemPrompt ? ['--rules', r.systemPrompt] : []),
      // No --add-dir: grok 1.0.97 fails the whole run ("a session works only in its cwd"). Other folders still work by full path.
      '-p', '--', r.prompt, // `--`: a prompt that starts with a dash or a grok command name stays the prompt
    ];
  },
  parse(raw, st) {
    const d = json(raw);
    if (!d) return {};
    if (d.type === 'system' && d.subtype === 'init') { st.paid = d.apiKeySource === 'user'; return {}; } // an API key bills dollars; a grok.com login doesn't
    if (d.type === 'stream_event') {
      const e = d.event;
      if (e?.type === 'message_start') st.newMsg = true;
      if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta' && st.chat) {
        const delta = (st.newMsg && st.text?.trim() ? '\n\n' : '') + e.delta.text; // each message is its own paragraph
        st.newMsg = false;
        st.text = (st.text ?? '') + delta;
        return { delta };
      }
      return {};
    }
    if (d.type === 'assistant') {
      const u = d.message?.usage;
      if (u) st.ctx = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      const content = d.message?.content ?? [];
      const tools = content.filter((c: any) => c.type === 'tool_use' || c.type === 'server_tool_use').map((c: any) => {
        const a = c.input ?? {};
        const what = a.path ?? a.file_path ?? a.command ?? a.pattern ?? a.query ?? a.url ?? '';
        return `→ ${c.name}${what ? ': ' + short(what) : ''}`;
      });
      if (tools.length) return { line: tools.join('  ') };
      const text = content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
      return !st.chat && text.trim() ? { line: short(text, 160) } : {};
    }
    if (d.type === 'user') {
      const err = (d.message?.content ?? []).find((c: any) => c.type === 'tool_result' && c.is_error);
      const msg = err && (typeof err.content === 'string' ? err.content : JSON.stringify(err.content));
      const why = msg?.match(/not executed: ([^"\\]+)/)?.[1] ?? (msg && /denied|blocked/i.test(msg) ? msg : null);
      return why ? { line: `denied: ${short(why, 160)}` } : {};
    }
    if (d.type === 'result') {
      const cost = typeof d.total_cost_usd === 'number' && d.total_cost_usd > 0 ? d.total_cost_usd : null;
      const text = String((st.chat ? st.text : d.result) || d.result || st.text || '').trim();
      const errs = Array.isArray(d.errors) && d.errors.length ? `error: ${short(d.errors.join('; '), 200)}` : '';
      const line = [cost != null && !st.paid ? `$${cost.toFixed(3)} list price (Grok plan)` : '', errs].filter(Boolean).join(' · ') || undefined;
      return { line, done: { ok: d.subtype === 'success' && !d.is_error && !!text, costUsd: st.paid ? cost : null, text, sessionId: d.session_id, ...(st.ctx ? { ctx: st.ctx } : {}) } };
    }
    return {};
  },
};

// OpenCode (v2, `@opencode/cli`): runs any provider it is set up with, a model on this computer included. Checked on 2.6.7.
// Runs through app/opencode-run.mjs, which adds live words, the allowed commands and the wait for the local model.
// Session ids must start with "ses", so the chat's id gets that prefix; a side chat's copy gets an id from OpenCode.
// OpenCode reads AGENTS.md and .claude/skills on its own, but not CLAUDE.md: opencode.jsonc in the Koji folder adds brain/.
// That file can also limit which providers may be used (`policies`); the wrapper keeps that limit in other folders.
const OC_CACHE = path.join(STATE_DIR, 'opencode-models.json');
let ocLive = readJson<{ at: number; models: string[] } | null>(OC_CACHE, null);
let ocFetching = false;
let ocFetchedThisRun = false;
function refreshOcModels() {
  if (ocFetching || (ocFetchedThisRun && ocLive && Date.now() - ocLive.at < COPILOT_TTL)) return;
  ocFetching = ocFetchedThisRun = true;
  // --standalone: without it, `opencode models` leaves a background server running.
  const t = spawnTarget('opencode', ['models', '--standalone']);
  let p: ReturnType<typeof spawnChild>;
  // Koji's opencode.jsonc by path, not by starting there: a folder a program runs in can't be deleted on Windows.
  const cfg = path.join(KOJI_HOME, 'opencode.jsonc');
  try {
    p = spawnChild(t.cmd, t.args, { cwd: os.tmpdir(), env: { ...process.env, ...(fs.existsSync(cfg) ? { OPENCODE_CONFIG: cfg } : {}) }, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { ocFetching = false; return; }
  let out = '';
  const timer = setTimeout(() => p.kill(), 60_000);
  for (const x of [timer, p, p.stdout as any]) x?.unref?.(); // a list being read shouldn't keep a script open
  p.on('error', () => { clearTimeout(timer); ocFetching = false; });
  p.stdout?.on('data', (d) => { out += d; });
  p.on('close', () => {
    clearTimeout(timer);
    ocFetching = false;
    const models = out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w.-]+\/\S+$/.test(l));
    if (models.length) { ocLive = { at: Date.now(), models }; try { writeJson(OC_CACHE, ocLive); } catch {} }
  });
}
const OC_GUIDE = [
  'OpenCode note: only some shell commands run here; any other is refused and you carry on without it.',
  'Allowed: git add/commit/log/status/diff/rm/show, ls, cat, head, tail, wc, grep, rg, date, pwd, node app/ask.mjs, node app/up.mjs, node app/new-chat.mjs. No ">" anywhere in a command.',
  'To read, search, write or change files, use your file tools. If you need the user to decide something, ask in your reply.',
].join('\n');
const ocSession = (id: string) => (id.startsWith('ses') ? id : `ses_${id}`);

const opencode: Adapter = {
  label: 'OpenCode',
  note: 'Whatever models OpenCode is set up with here, a local one included (that costs nothing). Allowed: files, search, read-only shell, git add/commit/log, web lookups.',
  caps: { dollarCap: false, allowlist: true, web: true, resume: true, images: false, limits: null, fork: true },
  cmd: process.execPath,
  check: 'opencode',
  get models() { refreshOcModels(); return ocLive?.models ?? []; },
  quietStderr: /permission requested: /, // the refusal shows as the tool's own line
  before: (r) => {
    const local = readJson<{ provider?: string } | null>(path.join(STATE_DIR, 'local-model.json'), null);
    if (!local?.provider || !r.model.startsWith(`${local.provider}/`)) return;
    // Started from the app, not from the run, so Stop on a reply doesn't take the model server down with it.
    spawnChild(process.execPath, [path.join(KOJI_HOME, 'app', 'local-model.mjs'), 'start'], { cwd: KOJI_HOME, env: { ...process.env, KOJI_HOME }, windowsHide: true, stdio: 'ignore' }).on('error', () => {});
  },
  command: (r) => {
    const s = r.session;
    const fresh = !s || s.first;
    const opts = {
      model: r.model, tools: r.tools, stream: !!s, dirs: r.addDirs ?? [],
      ...(s ? { session: ocSession(s.first && s.forkFrom ? s.forkFrom : s.id), fork: !!(s.first && s.forkFrom) } : {}),
    };
    const prompt = fresh && r.tools !== 'none' ? withSystem({ ...r, systemPrompt: [r.systemPrompt, OC_GUIDE].filter(Boolean).join('\n\n') }) : withSystem(r);
    return [path.join(KOJI_HOME, 'app', 'opencode-run.mjs'), JSON.stringify(opts), prompt];
  },
  parse(raw, st) {
    const d = json(raw);
    if (!d) return {};
    if (d.type === 'delta') {
      if (!st.chat || !d.text) return {};
      const delta = (st.part && st.part !== d.part ? '\n\n' : '') + d.text; // each block of text is its own paragraph
      st.part = d.part;
      return { delta };
    }
    const p = d.part ?? {};
    if (d.type === 'text' && p.text?.trim()) {
      (st.texts ??= []).push(p.text.trim());
      return st.chat ? {} : { line: short(p.text, 160) };
    }
    if (d.type === 'tool_use') {
      const a = p.state?.input ?? {};
      const what = a.path ?? a.filePath ?? a.command ?? a.pattern ?? a.query ?? a.url ?? a.name ?? a.description ?? '';
      const why = p.state?.status === 'error' ? String(p.state.error ?? 'failed') : '';
      const refused = /cannot ask the user for permission|Blocked by configuration policy/.test(why);
      return { line: `${refused ? 'denied' : '→'} ${p.tool}${what ? ': ' + short(what) : ''}${why && !refused ? ` (${short(why, 120)})` : ''}` };
    }
    if (d.type === 'step_finish') {
      const t = p.tokens;
      if (t) st.ctx = (t.input ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0) + (t.output ?? 0);
      if (typeof p.cost === 'number') st.cost = (st.cost ?? 0) + p.cost;
      return {};
    }
    if (d.type === 'retry') return { line: `trying again: ${short(d.error?.message, 160)}` };
    if (d.type === 'error') { st.err = String(d.error?.message ?? 'run failed'); return { line: `error: ${short(st.err, 200)}`, ...(LIMIT_TEXT.test(st.err) ? { limit: { resetsAt: null } } : {}) }; }
    if (d.type === 'end' || (d.type === 'error' && !d.sessionID)) {
      const texts: string[] = st.texts ?? [];
      const text = (st.chat ? texts.join('\n\n') : texts.at(-1) ?? '').trim(); // a chat keeps everything it said, a job its final answer
      const ok = d.code === 0 && !st.err && !!text;
      // A failed run says why first: the words it got out before failing are not the reason.
      return { done: { ok, costUsd: st.cost || null, text: ok ? text : [st.err, text].filter(Boolean).join('\n\n'), sessionId: d.sessionID ?? undefined, ...(st.ctx ? { ctx: st.ctx } : {}) } };
    }
    return {};
  },
};

export const ADAPTERS: Record<HarnessId, Adapter> = { claude, copilot, pi, codex, agy, grok, opencode };

/**
 * What to actually spawn. On Windows, npm installs CLIs as `.cmd` shims, and cmd.exe cuts arguments
 * at a newline (a multi-line chat message would lose the prompt and every flag after it). So for an
 * npm shim, run its script with node directly. Real executables and macOS/Linux are unchanged.
 */
export function spawnTarget(cmd: string, args: string[]): { cmd: string; args: string[] } {
  if (process.platform !== 'win32' || path.isAbsolute(cmd)) return { cmd, args };
  for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    if (fs.existsSync(path.join(dir, cmd + '.exe'))) break;
    const shim = path.join(dir, cmd + '.cmd');
    if (!fs.existsSync(shim)) continue;
    const text = fs.readFileSync(shim, 'utf8');
    const exe = text.match(/^"%dp0%\\([^"]+\.exe)"\s+%\*/m)?.[1]; // some packages ship a real program (OpenCode)
    if (exe && fs.existsSync(path.join(dir, exe))) return { cmd: path.join(dir, exe), args };
    const js = text.match(/"%dp0%\\([^"]+\.(?:js|mjs|cjs))"\s+%\*/)?.[1];
    if (js && fs.existsSync(path.join(dir, js))) return { cmd: process.execPath, args: [path.join(dir, js), ...args] };
    break;
  }
  return { cmd, args };
}

const cache = new Map<string, { ok: boolean; why: string; at: number }>();
/** Is the harness CLI installed and runnable? Re-checked every 5 minutes; failures say why. */
function check(id: HarnessId) {
  const a = ADAPTERS[id];
  const cmd = a.check ?? a.cmd;
  const hit = cache.get(cmd);
  if (hit && Date.now() - hit.at < 300_000) return hit;
  const r = spawnSync(cmd, ['--version'], { timeout: 20_000, windowsHide: true, encoding: 'utf8' });
  const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
  const why = r.error ? (code === 'ENOENT' ? `not installed (no \`${cmd}\` on PATH)` : `${cmd}: ${code ?? r.error.message}`)
    : r.status !== 0 ? `${cmd} --version exited ${r.status}${r.signal ? ' (' + r.signal + ')' : ''}: ${String(r.stderr ?? '').trim().slice(0, 120)}` : '';
  const res = { ok: !why, why, at: Date.now() };
  cache.set(cmd, res);
  return res;
}
export const available = (id: HarnessId) => check(id).ok;

/** Why a job can't run on this harness right now, or null if it can. */
export function unusable(id: HarnessId, enabled: Partial<Record<HarnessId, boolean>>): string | null {
  if (!ADAPTERS[id]) return `Unknown harness "${id}".`;
  if (!enabled[id]) return `${ADAPTERS[id].label} is turned off in Settings → Harnesses.`;
  const c = check(id);
  return c.ok ? null : `${ADAPTERS[id].label} is ${c.why}.`;
}

/** Every harness with its switch, install status, and models, for the UI. */
export function harnessList(enabled: Partial<Record<HarnessId, boolean>>) {
  return HARNESS_IDS.map((id) => {
    const c = check(id);
    return { id, label: ADAPTERS[id].label, enabled: !!enabled[id], available: c.ok, why: c.why, note: ADAPTERS[id].note, caps: ADAPTERS[id].caps, models: ADAPTERS[id].models };
  });
}
