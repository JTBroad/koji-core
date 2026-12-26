import path from 'node:path';
import { createRequire } from 'node:module';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { KOJI_HOME } from './paths';
import { sttReady } from './stt';
import { stopVoice, voices } from './tts';
import { turnReady } from './turn';

// Status → Setup → Voice: installs and removes the two voice parts from the page, by running the same scripts a terminal would.
// `ears` is what turns speech into text (app/voice-model.mjs), `voice` is what Koji speaks with (app/voice-out.mjs).
export type Part = 'ears' | 'voice';
export const PARTS: Part[] = ['ears', 'voice'];
const SCRIPT: Record<Part, string> = { ears: 'voice-model.mjs', voice: 'voice-out.mjs' };
const script = (p: Part) => path.join(KOJI_HOME, 'app', SCRIPT[p]);
const have = (p: Part) => (p === 'ears' ? sttReady() && turnReady() : voices().length > 0);

let child: ChildProcess | null = null, stopped = false;
let busy: { part: Part; action: 'install' | 'remove'; note: string; percent: number | null } | null = null;
let failed: { part: Part; text: string } | null = null;

// Only asked while the speaking voice is missing. A yes is kept; a no is asked again, since they may be installing Python right now.
let python = false;
const checkPython = () => python || new Promise<boolean>((ok) => execFile(process.execPath, [script('voice'), 'check'], { windowsHide: true, timeout: 20_000 }, (e) => ok((python = !e))));
/** The app package the ears run on. Missing when npm install couldn't get it. */
const earsPackage = () => { try { createRequire(import.meta.url).resolve('sherpa-onnx-node'); return true; } catch { return false; } };

export async function voiceSetup() {
  const voice = have('voice');
  return { ears: have('ears'), voice, python: voice || (!busy && await checkPython()) || python, earsPackage: earsPackage(), busy, failed, platform: process.platform };
}

/** One script, start to finish. Its last line is what the page shows; "(43%)" in it moves the bar. */
function run(part: Part, action: 'install' | 'remove'): Promise<boolean> {
  busy = { part, action, note: action === 'install' ? 'Starting' : 'Removing', percent: null };
  return new Promise((done) => {
    let out = '', over = false;
    const c = child = spawn(process.execPath, [script(part), ...(action === 'remove' ? ['remove'] : [])],
      { env: { ...process.env, KOJI_HOME, VOICE_SETUP: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    const read = (d: string) => {
      out = (out + d).slice(-4000);
      const last = out.trim().split(/\r?\n/).pop() ?? '';
      const pct = /\((\d+)%\)/.exec(last);
      if (busy && pct) Object.assign(busy, { note: last.replace(pct[0], '').trim(), percent: Number(pct[1]) });
    };
    c.stdout!.setEncoding('utf8').on('data', read);
    c.stderr!.setEncoding('utf8').on('data', read);
    c.stdin!.on('error', () => {});
    const end = (ok: boolean, why = '') => {
      if (over) return;
      over = true; child = null;
      if (!ok && !stopped) failed = { part, text: (why || out.trim().split(/\r?\n/).slice(-6).join('\n')).slice(-600) || 'It stopped without saying why.' };
      done(ok);
    };
    c.on('error', (e) => end(false, e.message));
    c.on('close', (code) => end(code === 0));
  });
}

/** Start in the background; the page asks how it's going. Returns a reason when it can't start. */
export function startVoiceSetup(action: 'install' | 'remove', parts: Part[]): string | null {
  if (busy) return 'Voice is already being set up.';
  const todo = parts.filter((p) => action === 'remove' || !have(p));
  failed = null; stopped = false;
  if (!todo.length) return null;
  busy = { part: todo[0], action, note: 'Starting', percent: null };
  void (async () => {
    try {
      if (action === 'remove' && todo.includes('voice')) await stopVoice();
      for (const p of todo) {
        if (await run(p, action) && !stopped) continue;
        if (stopped && !have(p)) await run(p, 'remove'); // no half-downloaded files left behind
        break;
      }
    } finally { busy = null; }
  })();
  return null;
}

/** Stop an install. What's already finished stays; the half-done part is cleared away. */
export function cancelVoiceSetup() {
  if (!busy) return;
  stopped = true;
  if (!child?.pid) return;
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
}
