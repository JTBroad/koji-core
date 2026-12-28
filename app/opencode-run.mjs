// One OpenCode run for the app (see the opencode adapter in src/lib/harnesses/index.ts).
//   node app/opencode-run.mjs <options as JSON> <message>
// `opencode run --format json` only prints finished blocks of text. This starts a private OpenCode server for the run,
// passes that output through, and adds the words as they are written: {"type":"delta","text":"..."}.
// Options: model, session, fork, tools ('none' | 'cycle' | 'scan'), dirs (extra folders it may use).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { config as localConfig, waitReady } from './local-model.mjs';

const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));

// Same reach as the other harnesses: files, search, a short list of commands, web lookups. A command that isn't listed
// is refused and the model is told, then carries on. The last rule that matches wins. OpenCode checks each part of a
// chained command on its own.
const SHELL = ['git add', 'git commit', 'git log', 'git status', 'git diff', 'git rm', 'git show', 'ls', 'dir', 'cat', 'date', 'grep', 'rg', 'pwd', 'head', 'tail', 'wc',
  'Get-ChildItem', 'Get-Content', 'Get-Item', 'Get-Date', 'Get-Location', 'Test-Path', 'Select-String',
  'node app/ask.mjs', 'node app/up.mjs', 'node app/new-chat.mjs'];
export function permissions(tools, dirs = [], skills = null) {
  const rule = (action, resource, effect) => ({ action, resource, effect });
  if (tools === 'none') return [rule('*', '*', 'deny')];
  return [
    rule('question', '*', 'deny'), // nobody can answer mid-run; it should ask in its reply
    rule('execute', '*', 'deny'), // lists its tools plainly instead of behind a code tool
    // its own scheduler, and tools that drive other sessions: Koji couldn't see or stop what those start
    rule('automation_*', '*', 'deny'), rule('opencode_*', '*', 'deny'),
    rule('shell', '*', 'ask'), ...SHELL.map((c) => rule('shell', `${c} *`, 'allow')),
    rule('shell', '*>*', 'ask'), // `ls > file` counts as an `ls`, so without this a listed command could overwrite any file
    // Outside this folder: nothing, but the folders the chat was given. Edits are checked on their own too, because its
    // worktree remover only asks for "edit". A path inside this folder is always written without the drive or first slash.
    ...['external_directory', 'edit'].flatMap((a) => [...(a === 'edit' ? ['*:/*', '/*'] : ['*']).map((p) => rule(a, p, 'ask')),
      ...dirs.map((d) => d.replace(/\\/g, '/')).flatMap((d) => [d, `${d}/*`]).map((d) => rule(a, d, 'allow'))]),
    ...(skills ? [rule('skill', '*', 'deny'), ...skills.map((n) => rule('skill', n, 'allow'))] : []),
    ...(tools === 'cycle' ? [rule('webfetch', '*', 'deny'), rule('websearch', '*', 'deny')] : []),
  ];
}

/** Koji's own skills, for a run in the Koji folder. OpenCode also lists every skill other tools have on this computer
 *  (96 here), and a local model reads that whole list before its first word. */
export function kojiSkills(home = HOME, cwd = process.cwd()) {
  if (path.resolve(cwd) !== path.resolve(home)) return null;
  try { return fs.readdirSync(path.join(home, '.claude', 'skills')).filter((d) => fs.existsSync(path.join(home, '.claude', 'skills', d, 'SKILL.md'))); } catch { return null; }
}

/** What a chat in another folder must keep from the Koji folder's opencode.jsonc: which providers may be used, and
 *  who answers web searches. null: there is no file that can be read. */
export function shared(home = HOME) {
  try {
    const text = fs.readFileSync(path.join(home, 'opencode.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
    const { policies = [], websearch } = JSON.parse(text);
    return { ...(policies.length ? { policies } : {}), ...(websearch === undefined ? {} : { websearch }) };
  } catch { return null; }
}

/** The program itself: npm's Windows .cmd shim would cut a message at its first new line. */
export function findOpencode() {
  if (process.platform !== 'win32') return 'opencode';
  for (const d of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    for (const f of [path.join(d, 'opencode.exe'), path.join(d, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe')]) if (fs.existsSync(f)) return f;
  }
  return 'opencode';
}

const say = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const fail = (message) => { say({ type: 'error', error: { message } }); process.exitCode = 1; };

async function main() {
  const o = JSON.parse(process.argv[2]);
  const message = process.argv[3] ?? '';
  const local = localConfig();
  if (local?.provider && o.model.startsWith(`${local.provider}/`)) {
    const why = await waitReady(local);
    if (why) return fail(why);
  }
  const bin = findOpencode();
  const keep = shared();
  if (keep === null && fs.existsSync(path.join(HOME, 'opencode.jsonc'))) return fail('opencode.jsonc in the Koji folder can\'t be read, so which providers are allowed is unknown. Fix it and try again.');
  const password = crypto.randomBytes(24).toString('base64url');
  const env = { ...process.env, OPENCODE_PASSWORD: password, OPENCODE_CONFIG_CONTENT: JSON.stringify({ permissions: permissions(o.tools, o.dirs, kojiSkills()), ...keep }) };

  // `--stdio`: prints {"url"} when up, and ends by itself when this script does (its stdin closes).
  const server = spawn(bin, ['serve', '--stdio', '--hostname', '127.0.0.1'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let serverErr = '';
  server.stderr.on('data', (d) => { serverErr = (serverErr + d).slice(-2000); });
  const url = await new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), 60_000);
    readline.createInterface({ input: server.stdout }).on('line', (l) => { try { const u = JSON.parse(l).url; if (u) { clearTimeout(t); resolve(u); } } catch { /* not the address line */ } });
    server.once('error', (e) => { serverErr = e.message; clearTimeout(t); resolve(null); });
    server.once('exit', () => { clearTimeout(t); resolve(null); });
  });
  if (!url) { server.kill(); return fail(`OpenCode didn't start${serverErr ? ': ' + serverErr.trim().split('\n').pop() : ''}`); }

  // The live words. Only this chat's own: a helper agent writes in its own session. Until the session is known
  // (a side chat gets a new one), they wait.
  let session = o.fork ? null : o.session;
  let held = [];
  const live = new AbortController();
  const word = (d) => { if (d.sessionID === session) say({ type: 'delta', text: d.delta, part: `${d.assistantMessageID}:${d.ordinal}` }); };
  const listening = fetch(`${url}/api/event`, { headers: { authorization: 'Basic ' + Buffer.from(`opencode:${password}`).toString('base64') }, signal: live.signal });
  const res = await listening.catch(() => null);
  if (res?.ok && o.stream) (async () => {
    let buf = '';
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.startsWith('data:') || !line.includes('session.text.delta')) continue;
        let e; try { e = JSON.parse(line.slice(5)); } catch { continue; }
        if (e.type !== 'session.text.delta') continue;
        if (session) word(e.data); else held.push(e.data);
      }
    }
  })().catch(() => {}); // it ends with the run

  const run = spawn(bin, ['run', '--server', url, '--format', 'json', '--title', 'Koji', '--model', o.model,
    ...(o.session ? ['--session', o.session] : []), ...(o.fork ? ['--fork'] : []), '--', message], { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
  readline.createInterface({ input: run.stdout }).on('line', (l) => {
    if (!session) { try { session = JSON.parse(l).sessionID ?? null; } catch { /* passed on below */ } if (session) { held.forEach(word); held = []; } }
    process.stdout.write(l + '\n');
  });
  const code = await new Promise((r) => { run.once('error', () => r(1)); run.once('close', (c) => r(c ?? 1)); });
  live.abort();
  say({ type: 'end', code, sessionID: session });
  server.stdin.end();
  setTimeout(() => server.kill(), 3000).unref();
  process.exitCode = code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
