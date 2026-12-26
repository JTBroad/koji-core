import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { KOJI_HOME } from '../paths';
import { familyOf } from '../models';

// Claude Code adapter: builds the command line for a headless run and turns its
// stream-json output into short human-readable log lines.

export interface HarnessRun {
  prompt: string;
  model: string;
  effort: string | null;
  maxUsd: number | null;
  allowedTools?: string[];
  cwd?: string; // the folder the run starts in (a workspace-folder chat): its settings files count too
  addDirs?: string[];
  noTools?: boolean; // e.g. the heartbeat gate: pure judgment, no tools
  systemPrompt?: string; // replaces Claude Code's default system prompt (much smaller context)
  // Chat: keep the session so the next message continues it, and stream text as it's written.
  sessionId?: string; // first turn: create the session with this UUID
  resume?: string; // later turns: continue this session
  forkFrom?: string; // with sessionId: start the new session as a copy of this one (a side chat); the original is left as it was
  partial?: boolean;
}

export function claudeCommand(run: HarnessRun): { cmd: string; args: string[] } {
  const args = [
    // A message starting with "-" (a bulleted list) would be read as an option and fail the run.
    '-p', run.prompt.startsWith('-') ? `\n${run.prompt}` : run.prompt,
    '--model', familyOf(run.model) ?? run.model, // the alias ("fable"): Claude Code picks its own latest version
    '--output-format', 'stream-json',
    '--verbose',
    '--strict-mcp-config', // no extra connectors: less context, less risk
  ];
  // Cycle runs log to logs/ and aren't saved as harness sessions, so those folders hold real conversations only.
  if (!run.sessionId && !run.resume) args.push('--no-session-persistence');
  if (run.sessionId) args.push('--session-id', run.sessionId);
  if (run.sessionId && run.forkFrom) args.push('--resume', run.forkFrom, '--fork-session');
  if (run.resume) args.push('--resume', run.resume);
  if (run.partial) args.push('--include-partial-messages');
  if (run.noTools) args.push('--tools', '');
  if (run.systemPrompt) args.push('--system-prompt', run.systemPrompt);
  if (run.maxUsd != null) args.push('--max-budget-usd', String(run.maxUsd));
  if (run.effort) args.push('--effort', run.effort);
  if (run.allowedTools?.length) args.push('--allowedTools', run.allowedTools.join(','));
  // Settings allow rules also apply to these runs, so deny every one the run didn't ask for (deny beats allow).
  const deny = denyRules(settingsAllowRules(run.cwd ? [KOJI_HOME, run.cwd] : [KOJI_HOME]), run.allowedTools ?? []);
  if (deny.length) args.push('--disallowedTools', deny.join(','));
  for (const dir of run.addDirs ?? []) if (fs.existsSync(dir)) args.push('--add-dir', dir);
  return { cmd: 'claude', args };
}

/** Allow rules from the settings files in these folders. Missing or broken files count as none. */
export function settingsAllowRules(dirs: string[]): string[] {
  const rules = new Set<string>();
  for (const dir of dirs)
    for (const file of ['settings.json', 'settings.local.json']) {
      try {
        const allow = JSON.parse(fs.readFileSync(path.join(dir, '.claude', file), 'utf8'))?.permissions?.allow;
        for (const rule of Array.isArray(allow) ? allow : []) if (typeof rule === 'string') rules.add(rule);
      } catch {
        // no file, or not JSON: nothing to add
      }
    }
  return [...rules];
}

/** The settings allow rules a run doesn't need. Caveat: a broad prefix like Bash(git *) also denies the run's own Bash(git add:*), so keep those out of the shipped settings. */
export function denyRules(allow: string[], needed: string[]): string[] {
  return allow.filter((rule) => !needed.some((n) => covers(n, rule)));
}

// Splits "Bash(git add:*)" or "Bash(git add *)" into tool, command prefix, and whether it ends in a wildcard.
const parseRule = (rule: string) => {
  const m = /^(\w+)\((.*)\)$/.exec(rule);
  if (!m) return { tool: rule, prefix: '', wild: false };
  const wild = /(:\*| \*)$/.test(m[2]);
  return { tool: m[1], prefix: wild ? m[2].slice(0, -2) : m[2], wild };
};

/** True when the run's own rule already allows everything the settings rule does. Denying such a rule
 *  would block the run's own commands: Bash(git add *) is Bash(git add:*) in the other spelling. */
export function covers(needed: string, rule: string): boolean {
  if (needed === rule) return true;
  const n = parseRule(needed);
  const r = parseRule(rule);
  if (n.tool !== r.tool || !n.wild || !n.prefix) return false;
  return r.prefix === n.prefix || r.prefix.startsWith(n.prefix + ' ');
}

/** Folders the dream cycle reads conversations from (outside the repo). */
export function transcriptDirs(): string[] {
  return [path.join(os.homedir(), '.claude', 'projects'), path.join(os.homedir(), '.pi', 'agent', 'sessions')];
}

export const CYCLE_TOOLS = [
  'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Skill',
  'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(git log:*)', 'Bash(git status:*)',
  'Bash(git diff:*)', 'Bash(git rm:*)', 'Bash(ls:*)', 'Bash(date:*)', 'Bash(grep:*)',
  'Bash(node app/ask.mjs:*)', // hand reading to a subagent (Haiku) through a workpad; its spend is logged to runs.jsonl
];

// Inbox items may need a quick lookup; web tools are read-only.
export const SCAN_TOOLS = [...CYCLE_TOOLS, 'WebSearch', 'WebFetch'];

export interface Parsed {
  line?: string; // human-readable log line, if any
  done?: { ok: boolean; costUsd: number | null; summary: string; text: string };
}

function short(s: unknown, n = 160): string {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

export function parseClaudeLine(raw: string): Parsed {
  let d: any;
  try {
    d = JSON.parse(raw);
  } catch {
    return raw.trim() ? { line: short(raw) } : {};
  }
  if (d.type === 'system' && d.subtype === 'init') return { line: `started (${d.model})` };
  if (d.type === 'assistant') {
    const parts: string[] = [];
    for (const c of d.message?.content ?? []) {
      if (c.type === 'text' && c.text?.trim()) parts.push(short(c.text));
      if (c.type === 'tool_use') {
        const i = c.input ?? {};
        const what = i.file_path ?? i.path ?? i.command ?? i.pattern ?? i.skill ?? '';
        parts.push(`→ ${c.name}${what ? ': ' + short(what, 100) : ''}`);
      }
    }
    return parts.length ? { line: parts.join('  ') } : {};
  }
  if (d.type === 'result') {
    const ok = d.subtype === 'success' && !d.is_error;
    return {
      line: ok ? 'finished' : `ended: ${d.subtype}`,
      done: { ok, costUsd: typeof d.total_cost_usd === 'number' ? d.total_cost_usd : null, summary: short(d.result, 300), text: String(d.result ?? '') },
    };
  }
  return {};
}
