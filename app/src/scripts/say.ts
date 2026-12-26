// Plays Koji's own voice: lines queue up, each is fetched from /api/say as sound and played in order.
// Used by Read aloud (speak.ts), voice mode (voice-mode.ts) and the Voice settings (Status → Setup). One player per page, so two things never talk at once.
import type { Line } from '../lib/say';
import { DEFAULT_SPEED, SPEEDS, stretch, trim } from '../lib/stretch';
import { toast } from './ui';

export interface Voice { name: string; kind: string; helper?: boolean }
/** The installed voices and the one Koji uses. Empty: none installed, so voice mode hides and Read aloud uses the browser's. */
export let voiceInfo: { voice: string; speed: number; voices: Voice[]; heardAs?: string[] } = { voice: '', speed: DEFAULT_SPEED, voices: [] };
const read = (q = '') => fetch('/api/say' + q).then((r) => r.json()).then((j) => { voiceInfo = j; return !!j.voices?.length; }).catch(() => false);
export const voiceReady: Promise<boolean> = typeof window === 'undefined' ? Promise.resolve(false) : read();
/** Load the voice ahead of the first line, and pick up a voice or speed changed on another device. */
export const warm = () => read('?warm');

/** Fill a voice list and a speed list, here and in Settings. A change is saved for every device, and Koji says a line so you hear it. */
export function voicePickers(voice: HTMLSelectElement, speed: HTMLSelectElement) {
  const paint = () => {
    voice.replaceChildren(...voiceInfo.voices.map((v) => new Option(v.name, v.name)));
    speed.replaceChildren(...SPEEDS.map((s) => new Option(`${s}×`, String(s))));
    voice.value = voiceInfo.voice; speed.value = String(voiceInfo.speed);
  };
  const save = async (set: { voice?: string; speed?: number }, text: string) => {
    voice.blur(); speed.blur(); unlock();
    const r = await fetch('/api/say', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(set) }).catch(() => null);
    if (!r?.ok) { paint(); return toast('Could not save that'); }
    Object.assign(voiceInfo, set);
    if (!now && !queue.length) say([{ text }]); // mid-reply, the next sentence shows it already
  };
  voice.onchange = () => { hush(); void save({ voice: voice.value }, `Hi, this is ${voice.value}. I'll be your voice from now on.`); };
  speed.onchange = () => void save({ speed: Number(speed.value) }, 'This is how fast I talk now. Is that better?');
  paint();
  return paint;
}

type Item = Line & { buf?: Promise<AudioBuffer | null> };
let ctx: AudioContext | null = null, meter: AnalyserNode | null = null, volume: GainNode | null = null, paused = false;
let queue: Item[] = [], node: AudioBufferSourceNode | null = null, now: Item | null = null;
let round = 0, running = false, held = false, failed = false;
let onDone: (() => void) | null = null;
const listeners = new Set<(l: Line | null) => void>();

/** Called with the line being said, and with null when it goes quiet. */
export const onLine = (fn: (l: Line | null) => void) => { listeners.add(fn); };
const tell = (i: Item | null) => { now = i; listeners.forEach((fn) => fn(i)); };

/** Browsers only allow sound after a tap: call this inside one. */
export function unlock(): AudioContext {
  if (!ctx) { ctx = new AudioContext(); meter = ctx.createAnalyser(); meter.fftSize = 256; volume = ctx.createGain(); meter.connect(volume).connect(ctx.destination); }
  if (!paused) void ctx.resume();
  return ctx;
}

async function load(i: Item): Promise<AudioBuffer | null> {
  try {
    const r = await fetch('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: i.text, voice: i.voice }) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Error ${r.status}`);
    const b = await unlock().decodeAudioData(await r.arrayBuffer());
    failed = false;
    return b;
  } catch (e) {
    if (!failed) toast(`I can’t speak right now: ${(e as Error).message}`); // once, not for every line
    failed = true;
    return null;
  }
}
/** The line as it will sound: less dead air, at the chosen speed. Done right before playing, so a new speed counts from the next sentence. */
function paced(b: AudioBuffer): AudioBuffer {
  const x = stretch(trim(b.getChannelData(0), b.sampleRate), b.sampleRate, voiceInfo.speed);
  const out = unlock().createBuffer(1, x.length, b.sampleRate);
  out.getChannelData(0).set(x);
  return out;
}
const ahead = () => queue.slice(0, 2).forEach((i) => (i.buf ??= load(i)));

async function pump() {
  if (running || held) return;
  running = true;
  const my = round;
  while (queue.length && !held) {
    ahead();
    const i = queue[0], b = await i.buf!;
    if (my !== round) return; // hushed meanwhile
    if (held) break;
    queue.shift(); ahead();
    if (!b) continue;
    tell(i);
    await new Promise<void>((done) => {
      node = unlock().createBufferSource();
      node.buffer = paced(b); node.connect(meter!); node.onended = () => done(); node.start();
    });
    if (my !== round) return;
    node = null;
  }
  running = false;
  if (now) tell(null); // only when a line really ended: a noise in the room also gets here
  if (!queue.length) { const d = onDone; onDone = null; d?.(); }
}

/** Say these lines after whatever is queued. `done` runs once: when it goes quiet, or is hushed. */
export function say(lines: Line[], done?: () => void) {
  if (done) onDone = done;
  queue.push(...lines.map((l) => ({ ...l })));
  void pump();
}
/** Stop talking and forget what was queued. */
export function hush() {
  round++; queue = []; running = false; pause(false);
  const n = node; node = null;
  try { n?.stop(); } catch { /* not started */ }
  if (now) tell(null);
  const d = onDone; onDone = null; d?.();
}
/** While the user talks: lines wait instead of playing. */
export function hold(on: boolean) { held = on; if (!on) void pump(); }

/** Hands-free: a sound while Koji talks lowers its voice; a real voice stops it mid-word, and it can go on from there. */
export function duck(on: boolean) { if (ctx) volume!.gain.setTargetAtTime(on ? 0.3 : 1, ctx.currentTime, 0.03); }
export function pause(on: boolean) { paused = on; if (!on) duck(false); void (on ? ctx?.suspend() : ctx?.resume()); }
/** Two soft notes: heard you, no need to look at the screen. Going down: the talk is over. */
export function chime(over = false) {
  const c = unlock();
  (over ? [780, 520] : [520, 780]).forEach((hz, i) => {
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.09;
    o.frequency.value = hz; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0005, t + 0.16);
    o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.18);
  });
}

/** Talking, or about to: sound is on its way. */
export const saying = () => !!now || (running && queue.length > 0);
export const nowSaying = () => now;
const wave = new Uint8Array(128);
/** How loud it is right now, 0 to 1, from Koji's voice or from `a` (the mic). */
export function level(a: AnalyserNode | null = now ? meter : null): number {
  if (!a) return 0;
  a.getByteTimeDomainData(wave);
  return Math.min(1, wave.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 40);
}
