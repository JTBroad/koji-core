#!/usr/bin/env node
// Preflight check for a new machine: can this folder run Koji? Run it before the first `node app/up.mjs`, and again if something breaks.
//   node app/doctor.mjs
// One line per check. A failure says what to do in one sentence. Exit 1 if anything required fails, else 0.
// Read-only: it installs nothing and changes nothing.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(APP, '..');
const win = process.platform === 'win32';
let failed = 0;

const say = (mark, what, fix) => console.log(`${mark} ${what}${fix ? `\n     ${fix}` : ''}`);
const ok = (what) => say('ok  ', what);
const warn = (what, fix) => say('warn', what, fix);
const fail = (what, fix) => { failed++; say('FAIL', what, fix); };
/** Output of a command, or null if it isn't installed. `shell` on Windows finds .cmd shims (npm, claude). */
const run = (cmd, args = []) => {
  const opts = { encoding: 'utf8', windowsHide: true, timeout: 15000 };
  const r = win ? spawnSync([cmd, ...args].join(' '), { ...opts, shell: true }) : spawnSync(cmd, args, opts); // args are fixed strings here
  return r.status === 0 ? (r.stdout || r.stderr).trim() : null;
};
const has = (cmd) => run(win ? 'where' : 'which', [cmd]) != null;

// Node
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj > 22 || (maj === 22 && min >= 12)) ok(`Node ${process.versions.node}`);
else fail(`Node ${process.versions.node} is too old`, 'Install Node 22.12 or newer from https://nodejs.org (the LTS build is fine).');

// git
const gitV = run('git', ['--version']);
if (!gitV) fail('git is not installed', 'Install git from https://git-scm.com; Koji keeps its memory and its undo history in it.');
else {
  ok(gitV);
  if (!run('git', ['config', 'user.name'])) warn('git has no user.name set', 'Run: git config --global user.name "Your Name" (and user.email), so commits have an author.');
  if (!fs.existsSync(path.join(HOME, '.git'))) warn('This folder is not a git repo yet', 'Normal on a new zip copy: node app/up.mjs starts one.');
}

// Harnesses: at least one is needed to do any work.
const harnesses = [['claude', 'Claude Code'], ['copilot', 'Copilot CLI'], ['pi', 'pi'], ['codex', 'Codex'], ['agy', 'Antigravity'], ['grok', 'Grok'], ['gemini', 'Gemini CLI'], ['opencode', 'opencode']].filter(([c]) => has(c)
  || (c === 'agy' && win && fs.existsSync(path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe'))) // its Windows installer skips PATH
  || (c === 'grok' && fs.existsSync(path.join(os.homedir(), '.grok', 'bin', win ? 'grok.exe' : 'grok')))); // installs to ~/.grok/bin
if (harnesses.length) ok(`Harness: ${harnesses.map(([, n]) => n).join(', ')}`);
else fail('No harness found (Claude Code, Copilot CLI, pi, Codex, Antigravity, Grok, Gemini CLI or opencode)', 'Install one and log in, e.g. npm install -g @anthropic-ai/claude-code, then run `claude` once.');

// Reach: are the files every harness reads in place? Files only; no model call, no login.
const at = (...p) => path.join(HOME, ...p);
const missing = ['AGENTS.md', 'brain/soul.md', 'brain/user.md', 'brain/voice.md'].filter((f) => !fs.existsSync(at(f)));
if (!missing.length) ok('Reach: AGENTS.md and brain/ (soul, user, voice) are in place');
else warn(`Reach: missing ${missing.join(', ')}`, 'Restore them from git (git checkout -- <file>); every harness starts from these.');

const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
if (real(at('.agents', 'skills')) && real(at('.agents', 'skills')) === real(at('.claude', 'skills'))) ok('Reach: .agents/skills points at .claude/skills (pi, Codex)');
else warn('Reach: .agents/skills is not a link to .claude/skills', "Normal on a new copy: node app/up.mjs makes it. If it's still here afterwards, move .agents/skills away and run that again.");

// opencode wants the SKILL.md `name:` to equal its folder name.
const skillsDir = at('.claude', 'skills');
const badSkills = (fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory()) : []).filter((d) => {
  try { return fs.readFileSync(path.join(skillsDir, d.name, 'SKILL.md'), 'utf8').match(/^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m)?.[1] !== d.name; } catch { return true; }
}).map((d) => d.name);
if (!badSkills.length) ok('Reach: every skill folder has a SKILL.md whose name matches (opencode)');
else warn(`Reach: skill name mismatch or missing SKILL.md: ${badSkills.join(', ')}`, 'Make the `name:` line in each SKILL.md equal its folder name.');

try {
  if (JSON.parse(fs.readFileSync(at('.gemini', 'settings.json'), 'utf8')).context?.fileName?.includes('AGENTS.md')) ok('Reach: .gemini/settings.json points Gemini CLI at AGENTS.md');
  else throw new Error('no AGENTS.md');
} catch { warn('Reach: .gemini/settings.json does not point at AGENTS.md', 'Gemini CLI reads GEMINI.md by default. Set {"context":{"fileName":["AGENTS.md"]}} in .gemini/settings.json.'); }

// Port
const port = Number(process.env.PORT || 4321);
const free = await new Promise((res) => {
  const s = net.createServer().once('error', () => res(false)).once('listening', () => s.close(() => res(true)));
  s.listen(port, '127.0.0.1');
});
if (free) ok(`Port ${port} is free`);
else warn(`Port ${port} is in use`, 'Fine if Koji is already running. Otherwise set PORT and TS_HTTPS_PORT (e.g. 4322 and 8443) when you run node app/up.mjs; both are remembered.');

// Autostart: without it the web app stays down after a reboot until `node app/up.mjs` is run.
if (run('node', [path.join(APP, 'autostart.mjs'), 'status'])?.startsWith('On')) ok('Autostart: the app starts at login');
else warn('Autostart is off', 'The web app stays down after a reboot until you run node app/up.mjs. Turn on: node app/autostart.mjs on');

// Native modules (optional: the web terminal and voice input). Before npm install, check the build tools instead.
const req = createRequire(path.join(APP, 'package.json'));
const loads = (m) => { try { req(m); return true; } catch { return false; } };
if (!fs.existsSync(path.join(APP, 'node_modules'))) {
  warn('app/node_modules is missing', 'Normal on a new copy: node app/up.mjs installs it.');
  if (process.platform === 'linux' && !(has('make') && (has('g++') || has('c++')) && has('python3')))
    warn('No C++ build tools (make, g++, python3)', 'Optional. Without them the web terminal is off. To get it: sudo apt install build-essential python3 (or your distro\'s equivalent), then npm install again.');
  if (process.platform === 'darwin' && run('xcode-select', ['-p']) == null)
    warn('No Xcode command line tools', 'Optional, for the web terminal: xcode-select --install, then npm install again.');
} else {
  if (loads('astro')) ok('App packages are installed'); else fail('App packages are incomplete', 'Run: cd app && npm install');
  if (loads('node-pty')) ok('Web terminal available (node-pty)');
  else warn('Web terminal is off (node-pty did not build)', 'Optional. Install C++ build tools (see README) and run npm install again.');
  if (!loads('sherpa-onnx-node')) warn('Voice input is off (sherpa-onnx-node is missing)', 'Optional. Run npm install again; everything else works without it.');
  if (!fs.existsSync(path.join(APP, '..', 'state', 'models', 'turn', 'smart-turn.onnx'))) warn('Hands-free voice mode is off', 'Optional: Status → Setup → Voice in the app, or node app/voice-model.mjs');
  if (!fs.existsSync(path.join(APP, '..', 'state', 'voice', 'ready.json'))) warn('Voice mode is off (no speaking voice installed)', 'Optional, needs Python 3.9 or newer: Status → Setup → Voice in the app, or node app/voice-out.mjs. Read aloud uses the browser voice until then.');
}

console.log(failed ? `\n${failed} required check(s) failed. Fix those, then run this again.` : `\nReady (${os.platform()}). Next: node app/up.mjs`);
process.exit(failed ? 1 : 0);
