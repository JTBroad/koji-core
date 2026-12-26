import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { KOJI_HOME, STATE_DIR, readJson } from './paths';
import { getControl } from './control';
import { DEFAULT_SPEED } from './stretch';

// Koji's speaking voice: Phonon on this computer's processor, kept loaded in app/voice-worker.py.
// Installed by `node app/voice-out.mjs` into state/voice/. The worker starts on first use and stops after 15 quiet minutes.
const DIR = path.join(STATE_DIR, 'voice');
const PY = process.platform === 'win32' ? path.join(DIR, 'venv', 'Scripts', 'python.exe') : path.join(DIR, 'venv', 'bin', 'python');
const IDLE_MS = 15 * 60_000;

export interface Voice { name: string; kind: string; helper?: boolean }
export const voices = (): Voice[] => readJson<{ voices?: Voice[] }>(path.join(DIR, 'ready.json'), {}).voices ?? [];
/** The voice Koji speaks with: the picked one (`voice` in state/control.json), else the first installed. */
export function myVoice(): string {
  const all = voices(), pick = getControl().voice;
  return all.find((v) => v.name === pick)?.name ?? all[0]?.name ?? '';
}

/** How fast Koji talks. The page does the speeding up (scripts/say.ts), so a change needs no new sound. */
export const mySpeed = () => getControl().voiceSpeed ?? DEFAULT_SPEED;

let worker: ChildProcess | null = null, idle: ReturnType<typeof setTimeout> | undefined, seq = 0;
const waiting = new Map<number, { ok: (b: Buffer) => void; no: (e: Error) => void }>();

function start(): ChildProcess {
  clearTimeout(idle);
  idle = setTimeout(() => worker?.stdin?.end(), IDLE_MS);
  idle.unref();
  if (worker && !worker.stdin!.writableEnded) return worker;
  // HF_HUB_OFFLINE: everything is on disk already, so nothing goes out
  const w = spawn(PY, [path.join(KOJI_HOME, 'app', 'voice-worker.py')], { env: { ...process.env, HF_HOME: path.join(DIR, 'hf'), HF_HUB_OFFLINE: '1' }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let buf = '', err = '';
  const mine = new Set<number>();
  const end = (why: string) => {
    if (worker === w) worker = null;
    for (const id of mine) { waiting.get(id)?.no(new Error(why)); waiting.delete(id); }
    mine.clear();
  };
  w.stdout!.setEncoding('utf8').on('data', (d: string) => {
    buf += d;
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const raw = buf.slice(0, i); buf = buf.slice(i + 1);
      let r: { id: number; wav?: string; error?: string };
      try { r = JSON.parse(raw); } catch { continue; }
      const p = waiting.get(r.id); waiting.delete(r.id); mine.delete(r.id);
      if (r.wav) p?.ok(Buffer.from(r.wav, 'base64')); else p?.no(new Error(r.error ?? 'no sound'));
    }
  });
  w.stderr!.setEncoding('utf8').on('data', (d: string) => { err = (err + d).slice(-400); });
  w.stdin!.on('error', () => {}); // the exit below says why
  w.on('error', (e) => end(e.message));
  w.on('exit', () => end(err.trim().split('\n').pop() || 'the voice stopped'));
  (w as any).mine = mine;
  return (worker = w);
}

/** Let go of the voice's files, so they can be removed. */
export function stopVoice(): Promise<void> {
  const w = worker;
  if (!w || w.exitCode !== null) return Promise.resolve();
  return new Promise((ok) => { w.once('exit', () => ok()); setTimeout(ok, 5000).unref(); w.kill(); });
}

/** Start the voice ahead of the first line, so it isn't late. */
export const warmVoice = () => { if (voices().length) start(); };

/** One line as a WAV. `voice`: another installed voice; unknown names get Koji's own. */
export function sayWav(text: string, voice?: string): Promise<Buffer> {
  const w = start(), id = ++seq;
  const name = voices().find((v) => v.name.toLowerCase() === voice?.toLowerCase())?.name ?? myVoice();
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no }); (w as any).mine.add(id);
    w.stdin!.write(JSON.stringify({ id, text, voice: name }) + '\n');
  });
}

/** Said to the model in front of a message sent from voice mode. Every harness gets it: it's plain text in the prompt. */
export function voiceNote(): string {
  const helpers = voices().filter((v) => v.helper && v.name !== myVoice()).map((v) => `${v.name} (${v.kind})`).join(', ');
  return `[Koji: voice mode. The user is listening and may not be looking at the screen; their words may come from speech-to-text. Start the reply with what to say out loud, inside a tag: <say>One to three short sentences in plain spoken words. No markdown, lists, paths or links.</say> Then add written details only if there is something worth reading, without repeating the spoken part. A question for the user belongs in the spoken part. If you'll use tools, first write a quick line such as <say>Give me a second, I'm checking your calendar.</say> and then do the work. That is your own voice. For a helper, a quote or a character use another one: <say voice="Harper">...</say>${helpers ? ` (you have ${helpers})` : ''}, only when it fits. This note covers this message only: no say tags in replies to messages without it.]`;
}
