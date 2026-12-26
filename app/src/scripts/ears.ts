// Hands-free voice mode's open mic. The page only watches how loud it is; the server (api/turn.ts) says whether a sound is a voice and
// whether the speaker is done, and turns the clip into words. Sound that isn't a voice is dropped, nothing is stored.
// maybe (a sound) → talking (it's a voice) → checking (a pause: done?) → words, or back to talking.
// While Koji talks, a sound too short or soft for that is a peek: Koji talks on, and only "stop" and the like count (a "stop" is
// barely 0.1 s of loud sound, less than it takes to tell a voice from Koji's own echo).
// Name only (the Say "Koji" mode): a voice changes nothing until the name is in it. Koji talks on, and the clip is dropped at its end.
import { isEcho, isMurmur, saidStop, trailsOff } from '../lib/heard';

export type EarState = 'quiet' | 'maybe' | 'talking' | 'checking';
export interface Ears { state: () => EarState; level: () => number; finish: () => void; drop: () => void; close: () => void; dead: () => boolean }
interface Opts {
  speaking: () => boolean; // Koji's voice is in the room, or was a moment ago
  spoken: () => string[]; // what it said lately
  names: () => string[]; // its name, and the ways the mic mishears it
  maybe: (over: boolean) => void; // a sound; `over`: while Koji talks
  voice: () => void; // someone really is talking
  nothing: () => void; // a noise, or Koji's own echo: carry on
  words: (text: string, over: boolean) => void;
  strict: () => boolean; // only listen to what has the name in it
  patient: () => boolean; // waiting for the name is mostly quiet: leave the mic on longer
  called: (text: string, over: boolean) => 'no' | 'bare' | 'yes'; // is the name in it?
  clean: (text: string) => string; // without Koji's own voice in front
  name: (over: boolean) => void; // just the name: what they want comes next
  stop: () => void; // "stop", said over Koji
  idle: () => void; // nobody has talked for a long time
  trouble: (why: string) => void;
}
const MS = 20 /* set in public/ears.js */, PRE = 900, SURE_MS = 400, PAUSE = 400, LONG_PAUSE = 2200, MAX = 290_000, IDLE = 10 * 60_000, IDLE_NAME = 60 * 60_000;
const LOOK = 1500, LOOK_AT = 4000, KEEP = 15_000; // name only: how often to look for the name, in how much sound, and how much from before it to keep
const SHORT = 80, WINDOW = 300, PEEK_PAUSE = 240, PEEK_MAX = 3000; // a short word: this much sound within the window
const MIN_VOICE = 0.12; // seconds: a short "yes" is about 0.3
const RETRY = [500, 1000, 2000]; // waits before asking again when the connection drops (a phone in a car)

/** Mic pieces as the 16 kHz sound the models want. */
async function to16k(parts: Float32Array[], rate: number): Promise<Float32Array> {
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  if (rate === 16000) return all;
  const off = new OfflineAudioContext(1, Math.ceil((all.length / rate) * 16000), 16000), src = off.createBufferSource(), b = off.createBuffer(1, all.length, rate);
  b.getChannelData(0).set(all); src.buffer = b; src.connect(off.destination); src.start();
  return (await off.startRendering()).getChannelData(0);
}

/** Same loudness every time: a quiet "stop" was heard as "yeah" or nothing. Only for clips with a voice in them. */
function loudEnough(x: Float32Array): Float32Array {
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  return top > 0.001 ? x.map((v) => (v * 0.7) / top) : x;
}

export async function openEars(o: Opts): Promise<Ears> {
  const ctx = new AudioContext(); // its own: pausing Koji's voice must not pause the mic
  let media: MediaStream | null = null;
  const shut = () => { media?.getTracks().forEach((t) => t.stop()); void ctx.close().catch(() => {}); };
  try {
    media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    await ctx.audioWorklet.addModule('/ears.js');
    void ctx.resume();
  } catch (e) { shut(); throw e; }
  const tap = new AudioWorkletNode(ctx, 'ears', { numberOfOutputs: 0 });
  ctx.createMediaStreamSource(media).connect(tap);

  let floor = 0.004, loudness = 0, hits = 0, guard = 1.4; // guard: how much louder than the room it must be while Koji talks; grows after an echo
  let recent: boolean[] = [], peek = false;
  let pre: Float32Array[] = [], clip: Float32Array[] | null = null, seq = 0;
  let strict = false, known = true, lastName = 0; // known: it's for Koji (always, unless name only)
  let over = false, sure = false, asking = false, asked = false, ms = 0, quiet = 0, more = 0, lastText = '', lastLook = 0, lastVoice = Date.now(), closed = false, state: EarState = 'quiet';

  const post = async (path: string, parts: Float32Array[]) => {
    const my = seq, x = await to16k(parts, ctx.sampleRate), body = (path === '/api/transcribe' ? loudEnough(x) : x) as BodyInit;
    // The mic keeps recording meanwhile, so asking again loses nothing. A dead connection can hang, so it gets a time limit that fits the clip.
    const go = async (tries: number): Promise<Response> => {
      try { return await fetch(path, { method: 'POST', body, signal: AbortSignal.timeout(8000 + Math.round(x.byteLength / 50)) }); }
      catch (e) {
        if (tries >= RETRY.length || closed || my !== seq) throw e;
        await new Promise((done) => setTimeout(done, RETRY[tries]));
        return go(tries + 1);
      }
    };
    const r = await go(0), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
    return j;
  };
  const last = (n: number) => clip!.slice(-Math.round(n / MS));
  const reset = () => { clip = null; pre = []; seq++; hits = more = 0; lastText = ''; recent = []; peek = sure = asking = asked = false; state = 'quiet'; };
  const nothing = () => { reset(); o.nothing(); };
  /** One question to the server at a time; the answer is ignored if the clip is gone by then. */
  async function ask(fn: () => Promise<void>) {
    asking = true;
    const my = seq;
    try { await fn(); } catch (e) { if (my === seq && !closed) { nothing(); o.trouble((e as Error).message); } }
    if (my === seq) asking = false;
  }
  const isVoice = () => ask(async () => {
    const my = seq, { voice } = await post('/api/turn?voice', last(3000));
    if (my !== seq) return;
    if (voice < MIN_VOICE) { floor = Math.max(floor, loudness); return nothing(); } // a noise: get used to it
    sure = true; lastVoice = Date.now();
    if (known) { state = 'talking'; o.voice(); }
  });
  /** Name only: is the name in the last few seconds? Then it's a normal message from here. */
  const lookForName = () => ask(async () => {
    const my = seq, { text } = await post('/api/transcribe', last(LOOK_AT));
    if (my !== seq || !text) return;
    if (over && quiet >= PEEK_PAUSE && saidStop(text, o.spoken(), o.names())) { // not in the middle of a line: "Quiet night" isn't "quiet"
      reset(); return o.stop();
    }
    if (o.called(text, over) !== 'no') { known = true; state = 'talking'; o.voice(); }
  });
  /** A pause. Done? Turn it into words; still going? Wait. `force`: a long pause, or the Send button. */
  const check = (force: boolean) => ask(async () => {
    const my = seq;
    if (!force) {
      const { done } = await post('/api/turn', last(8000));
      if (my !== seq || quiet < PAUSE) return; // dropped, or talking again
      if (done < 0.5) return;
    }
    if (known) state = 'checking';
    more = 0;
    const len = clip!.length;
    const { text } = await post('/api/transcribe', clip!.slice()); // all of it: a word can have come while the server was looking at the pause
    if (my !== seq) return;
    // Another word came while this was on its way: not done after all, so look again at the next pause. The same words twice: it was only noise.
    if ((more >= SHORT || (more && quiet < PAUSE)) && ms < MAX && text !== lastText) { lastText = text; asked = false; if (known) state = 'talking'; return; }
    if (!force && (quiet < PAUSE || trailsOff(text))) { if (known) state = 'talking'; return; }
    if (over && saidStop(text ?? '', o.spoken(), o.names())) { reset(); return o.stop(); }
    const was = over, echo = was && isEcho(text ?? '', o.spoken());
    if (echo && text) guard = Math.min(4, guard * 1.3);
    if (!text || echo || isMurmur(text)) return nothing();
    if (strict) {
      const c = o.called(text, was);
      if (c === 'bare') { reset(); return o.name(was); }
      if (c === 'no' && !known) return nothing();
    }
    const tail = clip!.slice(len).slice(-PRE / MS); reset(); pre = tail; // a next word may be starting right now
    o.words(strict && was ? o.clean(text) : text, was);
  });

  /** A short sound over Koji: only worth stopping for if it was "stop". */
  const peekStop = () => ask(async () => {
    const my = seq, heard = clip!.slice();
    const { voice } = await post('/api/turn?voice', heard);
    const { text } = voice ? await post('/api/transcribe', heard) : { text: '' };
    if (my !== seq) return;
    if (saidStop(text ?? '', o.spoken(), o.names())) { reset(); return o.stop(); }
    if (!peek || (quiet < PEEK_PAUSE && ms < PEEK_MAX)) return; // it went on: heard in full by now, or looked at again at the next pause
    const tail = last(PRE); reset(); pre = tail; // "Koji," and then "stop"
  });

  tap.port.onmessage = (e: MessageEvent<Float32Array>) => {
    if (closed) return;
    const f = e.data, rms = Math.sqrt(f.reduce((s, v) => s + v * v, 0) / f.length);
    loudness += (rms - loudness) * 0.3;
    const sound = rms > Math.max(0.006, floor * 2.5), loud = rms > Math.max(0.006, floor * 2.5) * (o.speaking() && !(sure && known) ? guard : 1); // once it's a voice, Koji is paused: hear the soft words too
    hits = loud ? hits + 1 : Math.max(0, hits - 1);
    recent.push(sound); if (recent.length > WINDOW / MS) recent.shift();
    const short = recent.filter(Boolean).length * MS >= SHORT, long = hits * MS >= 160;
    if (!clip) {
      floor += (rms - floor) * (rms < floor ? 0.3 : 0.01);
      pre.push(f); if (pre.length > PRE / MS) pre.shift();
      if (short || long) {
        clip = pre; pre = []; over = o.speaking(); peek = over && !long; sure = asked = false; ms = quiet = lastLook = lastName = 0;
        strict = o.strict(); known = !strict;
        if (!peek) { state = 'maybe'; if (known) o.maybe(over); }
      } else if (Date.now() - lastVoice > (o.patient() ? IDLE_NAME : IDLE)) { lastVoice = Date.now(); o.idle(); }
      return;
    }
    clip.push(f); ms += MS;
    if (peek ? sound : hits > 1 && loud) { quiet = 0; more += MS; asked = false; } else quiet += MS;
    if (peek && long) { peek = false; state = 'maybe'; if (known) o.maybe(over); }
    if (!known && o.speaking()) over = true; // Koji didn't wait, so its voice can be in here too
    if (asking) return;
    if (peek) { if (quiet >= PEEK_PAUSE || ms >= PEEK_MAX) void peekStop(); return; }
    if (!sure) { if (ms >= SURE_MS) void isVoice(); return; }
    if (ms >= MAX || quiet >= LONG_PAUSE) return void check(true);
    if (quiet >= PAUSE && !asked) { asked = true; return void check(false); }
    if (!known) {
      if (ms - lastName >= LOOK) { lastName = ms; return void lookForName(); }
      if (clip.length > (KEEP + 5000) / MS) clip = last(KEEP);
    }
    // Talking for a while with no pause: maybe it's only the room by now (a fan, a car)
    if (ms - lastLook > 3000 && !quiet) {
      lastLook = ms;
      void ask(async () => { const my = seq, { voice } = await post('/api/turn?voice', last(1500)); if (my === seq && voice < MIN_VOICE) floor = Math.max(floor, loudness); });
    }
  };

  return {
    state: () => state,
    level: () => Math.min(1, loudness * 12),
    finish: () => { if (clip && !asking) void check(true); else if (clip) quiet = LONG_PAUSE; },
    drop: () => { if (clip) nothing(); },
    close: () => { closed = true; seq++; clip = null; tap.port.onmessage = null; shut(); },
    dead: () => ctx.state === 'closed' || !media!.getAudioTracks().some((t) => t.readyState === 'live'),
  };
}
