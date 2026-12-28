// Voice mode: the message box turns into a bar. Tap the mic, talk, tap again: it's sent, and Koji answers out loud and in text.
// Hands-free (picked above the bar): the mic stays open (ears.ts), a finished sentence is sent by itself, and talking over Koji cuts it off.
// Say "Koji" (the third choice there): hands-free, but anything without its name is ignored. The name alone opens a few seconds to say the rest.
// A request with the name starts a talk: no name needed until "thanks, Koji", or half a minute with nobody talking (talkTime in lib/heard.ts).
// Koji marks what to say with <say> (lib/say.ts); sentences are said as they stream in. Works in any chat and on every harness
// (one that doesn't stream just speaks at the end). The switch is per browser, so the desktop doesn't talk when the phone does.
import { $, toast, AGENT } from './ui';
import { line, toPcm16k } from './composer';
import { lineKey, liveLines, sentences, type Line } from '../lib/say';
import { isBroadcast, mask } from './broadcast';
import { speakable } from './speak';
import { openEars, type Ears } from './ears';
import { afterEcho, called, talkTime, thanked } from '../lib/heard';
import { chime, duck, hold, hush, level, nowSaying, onLine, pause, say, saying, unlock, voiceInfo, voicePickers, voiceReady, warm } from './say';

const I = {
  mic: line('<rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />'),
  send: line('<path d="M12 19V5M6 11l6-6 6 6" />'), stop: line('<rect x="7" y="7" width="10" height="10" rx="2" />'),
  keys: line('<rect x="3" y="6" width="18" height="12" rx="2" /><path d="M7 10h.01M11 10h.01M15 10h.01M8 14h8" />'),
  off: line('<path d="M9 9v2a3 3 0 0 0 5 2.2M15 10V6a3 3 0 0 0-5.6-1.5M5 11a7 7 0 0 0 11.5 5.4M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 3l16 18" />'),
  drop: line('<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />'),
};
const WAIT = ['Give me a second.', 'Let me think about that.', 'One moment.'];
const FREE = 'koji.handsFree'; // per browser: the desktop can be hands-free while the phone isn't
const NAME = 'koji.nameOnly', REST_MS = 8000, TALK_MS = 30_000; // per browser too; how long the name alone keeps the mic ready; how much quiet ends a talk
const WAIT_MS = 6000, MAX_REC_MS = 290_000; // the server takes 5 minutes of sound

export interface Heard { time: string; role: string; text: string; said?: Line[]; alongside?: string; ran?: boolean }

export function mountVoice(o: {
  send: (text: string) => Promise<boolean>; // false: it wasn't sent, and the words are in the message box
  working: () => boolean; // a reply is on its way in this chat
  draft: () => boolean; // something is already typed or attached
  messages: () => Heard[];
}) {
  let on = false, typing = false; // typing: voice is on, but the message box is back
  let rec: MediaRecorder | null = null, keep = true, starting = false, hearing = false, mic: AnalyserNode | null = null, limit: ReturnType<typeof setTimeout> | undefined;
  let stream = '', said = new Set<string>(), quiet = false; // this turn: its text so far, the sentences already said, and "you cut me off"
  let handled = new Set<string>(); // replies already spoken, or there before voice mode was turned on
  let filler: ReturnType<typeof setTimeout> | undefined, awake: { release(): Promise<void> } | null = null;
  let free = localStorage.getItem(FREE) === '1', canFree = false, muted = false, ears: Ears | null = null, opening = 0;
  let nameOnly = localStorage.getItem(NAME) === '1', waiting = false, rest: ReturnType<typeof setTimeout> | undefined; // waiting: the name was said, the rest comes next
  const names = () => [AGENT, ...(voiceInfo.heardAs ?? [])]; // taught in Status → Setup → Voice
  const convo = talkTime(TALK_MS); // only used with nameOnly
  let asked = false; // Koji's last reply had a question in it
  const asks = (s: string) => /\?["”’)*_]*\s*$/m.test(s);
  let lately: { text: string; at: number }[] = []; // what Koji said in the last seconds, to tell its echo from the user
  let repaint = () => {}; // the voice and speed lists in the bar
  const talk = $('voice-talk') as HTMLButtonElement, left = $('voice-left') as HTMLButtonElement;

  const speakLines = (ls: Line[]) => {
    const fresh = ls.filter((l) => !said.has(lineKey(l)));
    if (!fresh.length) return;
    clearTimeout(filler);
    fresh.forEach((l) => { said.add(lineKey(l)); asked ||= asks(l.text); });
    say(fresh.map((l) => (isBroadcast() ? { ...l, text: mask(l.text) } : l)));
  };
  const newTurn = () => { stream = ''; said = new Set(); quiet = false; clearTimeout(filler); };

  const mode = () => (!free ? 'tap' : nameOnly ? 'name' : 'free');
  function view() {
    $('voice-bar').classList.toggle('hidden', !on || typing);
    $('voice-modes').classList.toggle('hidden', !on || typing || !canFree);
    $('voice-modes').querySelectorAll<HTMLElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode())));
    void listenFreely();
    $('msg-box').classList.toggle('hidden', on && !typing);
    $('voice-typing').classList.toggle('hidden', !on || !typing);
    $('voice-on').setAttribute('aria-pressed', String(on));
    $('voice-on').title = on ? 'Back to the voice bar' : 'Voice mode: talk, and hear the answers';
    $('voice-on').setAttribute('aria-label', $('voice-on').title);
  }
  async function stayAwake() {
    if (on && !awake && document.visibilityState === 'visible') awake = await (navigator as any).wakeLock?.request('screen').catch(() => null) ?? null;
    if (!on) { void awake?.release().catch(() => {}); awake = null; }
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { awake = null; return; } void stayAwake(); if (ears?.dead()) { shutEars(); void listenFreely(); } }); // phones take the mic away in the background

  // Hands-free. The mic is open only while the bar is showing, in this mode, and not muted.
  /** The name alone was said: whatever comes in the next seconds is for Koji. Nothing came: back to waiting for the name. */
  const waitForRest = (w: boolean) => { waiting = w; clearTimeout(rest); if (w) rest = setTimeout(restOver, REST_MS); };
  const restOver = () => { if (ears && ears.state() !== 'quiet') { rest = setTimeout(restOver, 500); return; } waiting = false; pause(false); hold(false); };
  const shutEars = () => { opening++; if (waiting) { waitForRest(false); pause(false); hold(false); } if (!ears) return; ears.drop(); ears.close(); ears = null; };
  async function listenFreely() {
    if (!(on && free && canFree && !typing && !muted)) return shutEars();
    if (ears || starting) return;
    starting = true;
    const my = ++opening;
    void fetch('/api/turn?warm');
    try {
      const e = await openEars({
        speaking: () => { const now = nowSaying(); return !waiting && !!now || Date.now() - (lately.at(-1)?.at ?? 0) < 700; },
        spoken: () => lately.map((l) => l.text), names,
        maybe: (over) => { if (over) duck(true); },
        voice: () => { hold(true); if (saying()) pause(true); },
        nothing: () => { if (!waiting) { pause(false); hold(false); } },
        strict: () => nameOnly && !waiting && !convo.open(saying()),
        patient: () => nameOnly,
        called: (text, over) => called(text, names(), over ? lately.map((l) => l.text) : []),
        clean: (text) => afterEcho(text, names(), lately.map((l) => l.text)),
        name: () => { hold(true); if (saying()) pause(true); waitForRest(true); chime(); },
        words: (text, over) => void freeWords(text, over),
        stop: () => { waitForRest(false); if (saying()) { quiet = o.working(); hush(); } pause(false); hold(false); }, // just be quiet
        idle: () => { muted = true; view(); toast(`${nameOnly ? 'An hour of quiet' : 'Ten quiet minutes'}, so I turned the mic off. Tap it to go on`); },
        trouble: (why) => toast(`I couldn’t hear that: ${why}`),
      });
      if (my !== opening) return e.close(); // switched off while the browser asked
      ears = e;
    } catch {
      if (my !== opening) return;
      setFree(false); toast('Microphone not available (allow it, and use https or localhost)');
    } finally { starting = false; if (my !== opening) void listenFreely(); }
  }
  async function freeWords(text: string, over: boolean) {
    const end = nameOnly ? thanked(text, names(), asked) : 'no';
    if (end === 'bye') { // only thanks: nothing to send. An answer still being written goes on, one that's done stops talking
      waitForRest(false); convo.end();
      if (saying() && !o.working()) hush();
      pause(false); hold(false); return chime(true);
    }
    if (nameOnly) end === 'send' ? convo.end() : convo.heard();
    asked = false;
    const cut = (over || waiting) && saying();
    waitForRest(false);
    if (cut) { quiet = o.working(); hush(); }
    chime();
    pause(false); hearing = true;
    try { if (!(await o.send(text))) { typing = true; view(); } } // the words wait in the message box
    finally { hearing = false; hold(false); }
  }
  function setFree(f: boolean) {
    free = f; muted = false; convo.end();
    localStorage.setItem(FREE, f ? '1' : '0');
    if (f && rec) cancel();
    view();
  }
  $('voice-modes').onclick = (e) => {
    const m = (e.target as HTMLElement).closest<HTMLElement>('button')?.dataset.mode;
    if (!m || m === mode()) return;
    unlock();
    if (m !== 'tap') { nameOnly = m === 'name'; localStorage.setItem(NAME, nameOnly ? '1' : '0'); }
    if (waiting) { waitForRest(false); pause(false); hold(false); }
    if (m === 'name' && !voiceInfo.heardAs?.length) toast(`If I miss “${AGENT}”, teach me how you say it: Status → Setup → Voice`);
    ears?.drop(); setFree(m !== 'tap'); // what's being said right now started under the old rule
  };

  function start() {
    unlock();
    if (on) { typing = false; return view(); }
    on = true; typing = muted = false; newTurn();
    handled = new Set(o.messages().map((m) => m.time));
    void warm().then(() => repaint());
    view(); void stayAwake(); requestAnimationFrame(draw);
  }
  function end() {
    if (!on) return;
    cancel(); hush(); newTurn(); convo.end();
    on = typing = false;
    view(); void stayAwake();
  }

  async function listen() {
    if (starting) return;
    if (saying()) { quiet = o.working(); hush(); } // you cut me off: the rest of this reply stays text
    starting = true; hold(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!on) { media.getTracks().forEach((t) => t.stop()); hold(false); return; } // turned off while the browser asked
      const chunks: Blob[] = [], src = unlock().createMediaStreamSource(media);
      mic = unlock().createAnalyser(); mic.fftSize = 256; src.connect(mic);
      keep = true;
      const r = rec = new MediaRecorder(media);
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        clearTimeout(limit); media.getTracks().forEach((t) => t.stop()); src.disconnect(); mic = null; rec = null;
        if (keep) void heard(new Blob(chunks, { type: r.mimeType })); else hold(false);
      };
      r.start();
      limit = setTimeout(() => { toast('Five minutes is the most I can take in one go, so I’m sending this'); done(); }, MAX_REC_MS);
    } catch { hold(false); toast('Microphone not available (allow it, and use https or localhost)'); }
    finally { starting = false; }
  }
  const done = () => { if (rec?.state === 'recording') rec.stop(); };
  const cancel = () => { keep = false; done(); };

  async function heard(blob: Blob) {
    hearing = true;
    try {
      const r = await fetch('/api/transcribe', { method: 'POST', body: await toPcm16k(blob) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error ?? `Error ${r.status}`);
      if (!j.text) { toast('Didn’t catch anything'); return; }
      if (!on) return; // turned off meanwhile
      if (!(await o.send(j.text))) { typing = true; view(); } // the words wait in the message box
    } catch (e) { toast(`I couldn’t hear that: ${(e as Error).message}`); }
    finally { hearing = false; hold(false); }
  }

  talk.onclick = () => {
    unlock();
    if (!free || rec) return rec ? done() : void listen();
    if (ears && ears.state() !== 'quiet' && ears.state() !== 'maybe') ears.finish();
    else if (saying()) { quiet = o.working(); hush(); }
    else { muted = !muted; view(); }
  };
  left.onclick = () => {
    if (rec) cancel();
    else if (ears && ears.state() === 'talking') ears.drop();
    else if (!free && saying()) { quiet = o.working(); hush(); }
    else { typing = true; view(); ($('msg') as HTMLTextAreaElement).focus(); }
  };
  $('voice-end').onclick = $('voice-quit').onclick = end;
  $('voice-on').onclick = start;

  // Light up the sentence being said, in the reply and in its live text's place once it's drawn
  function light() {
    const l = nowSaying();
    document.querySelectorAll<HTMLElement>('#thread [data-line]').forEach((s) => s.classList.toggle('now', !!l && s.textContent === l.text));
  }
  onLine(light);
  onLine((l) => { // starts and ends both count: the room still hears the end of a line
    const now = Date.now();
    convo.spoke();
    if (l) lately.push({ text: l.text, at: now }); else if (lately.length) lately[lately.length - 1].at = now;
    lately = lately.filter((x) => now - x.at < 15_000);
  });

  const label = (s: string) => {
    const who = nowSaying()?.voice, needName = nameOnly && !convo.open(saying());
    return s === 'listening' ? (free ? 'I hear you' : 'Tap to send') : s === 'muted' ? 'Tap to turn on' : s === 'hearing' ? 'Got it…' : s === 'speaking' ? (who && who !== voiceInfo.voice ? `${who} talking` : free && ears ? (needName ? `Say “${AGENT}” to cut in` : 'Talk to cut in') : 'Tap to cut in')
      : s === 'thinking' ? 'Working on it' : o.draft() ? 'Your draft goes too' : waiting ? 'Go ahead' : free ? (needName ? `Say “${AGENT}”` : 'Just talk') : 'Tap to talk';
  };
  let shown = '', lv = 0;
  const canvas = $('voice-wave') as HTMLCanvasElement;
  function draw(t: number) {
    if (!on) return;
    requestAnimationFrame(draw);
    if (typing) return;
    const heard = ears?.state();
    const s = rec || heard === 'talking' ? 'listening' : hearing || heard === 'checking' ? 'hearing' : waiting ? 'idle' : saying() ? 'speaking' : free && muted ? 'muted' : o.working() ? 'thinking' : 'idle';
    const text = label(s), open = !!rec || !!ears && !ears.dead(); // open: the browser really has the mic, also while Koji thinks or talks
    if (`${s}|${text}|${free}|${open}` !== shown) {
      shown = `${s}|${text}|${free}|${open}`;
      $('voice-mic').textContent = open ? 'Mic on' : 'Mic off';
      $('voice-mic').toggleAttribute('data-on', open);
      $('voice-bar').dataset.s = s;
      $('voice-state').textContent = text;
      const set = (b: HTMLButtonElement, icon: string, name: string) => { b.innerHTML = icon; b.title = name; b.setAttribute('aria-label', name); };
      set(talk, s === 'listening' ? I.send : free && s === 'speaking' ? I.stop : s === 'muted' ? I.off : I.mic,
        s === 'listening' ? 'Send' : free ? (s === 'speaking' ? 'Stop talking' : s === 'muted' ? 'Turn the mic on' : 'Turn the mic off') : s === 'speaking' ? 'Cut in and talk' : 'Talk');
      talk.disabled = s === 'hearing';
      set(left, s === 'listening' ? I.drop : s === 'speaking' && !free ? I.stop : I.keys, s === 'listening' ? 'Throw this recording away' : s === 'speaking' && !free ? 'Stop talking' : 'Type instead');
    }
    const goal = s === 'listening' || (s === 'idle' && ears) ? (ears ? ears.level() : level(mic)) : s === 'speaking' ? level() : s === 'thinking' || s === 'hearing' ? 0.14 + 0.08 * Math.sin(t / 300) : 0;
    lv += (goal - lv) * 0.3;
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    const c = canvas.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, w, h);
    c.fillStyle = getComputedStyle(canvas).color;
    const n = Math.floor(w / 7);
    for (let i = 0; i < n; i++) {
      const mid = 1 - Math.abs(i / (n - 1) - 0.5) * 1.5, bh = Math.max(3, h * lv * mid * (0.6 + 0.4 * Math.sin(t / 110 + i * 1.7)));
      c.beginPath(); c.roundRect(i * 7 + 2, (h - bh) / 2, 3, bh, 1.5); c.fill();
    }
  }

  const ready = (path: string) => fetch(path).then((r) => r.json()).catch(() => ({}));
  void Promise.all([voiceReady, ready('/api/transcribe'), ready('/api/turn')]).then(([ok, stt, turn]) => {
    if (!ok || !stt.ready || !navigator.mediaDevices?.getUserMedia) return; // no voice, no ears, or not https: no button
    canFree = !!turn.ready && 'AudioWorkletNode' in window; // else only tap to talk, and no switch
    if (!canFree) free = false;
    repaint = voicePickers($('voice-pick') as HTMLSelectElement, $('voice-speed') as HTMLSelectElement);
    $('voice-on').innerHTML = line('<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4" />');
    $('voice-on').classList.remove('hidden'); view();
  });

  return {
    on: () => on,
    end,
    /** A message went out: a new turn starts, and a short line covers a long wait. */
    sent: (queued: boolean) => {
      if (!on || queued) return;
      newTurn();
      filler = setTimeout(() => { if (o.working() && !saying() && !said.size) say([{ text: WAIT[Math.floor(Math.random() * WAIT.length)] }]); }, WAIT_MS);
    },
    /** Text of the reply being written. */
    delta: (d: string) => { if (!on) return; stream += d; if (!quiet) speakLines(liveLines(stream)); },
    /** The thread was reloaded: say what's new in it that streaming didn't. */
    sync: () => {
      if (!on) return;
      for (const m of o.messages()) {
        if (handled.has(m.time)) continue;
        handled.add(m.time);
        if ((m.role !== 'assistant' && m.role !== 'error') || m.alongside || m.ran) continue;
        asked = asks(m.said?.length ? m.said.map((l) => l.text).join('\n') : m.text);
        if (!quiet) {
          if (m.role === 'error') speakLines([{ text: m.text === 'Stopped.' ? 'Okay, I stopped.' : 'That didn’t work. The error is on your screen.' }]);
          else if (m.said?.length) speakLines(m.said.flatMap((l) => sentences(l.text).map((text) => ({ ...l, text }))));
          else { // no spoken part in the answer: the first sentences will do
            const all = sentences(speakable(m.text)), first = all.slice(0, 2);
            speakLines([...first, ...(all.length > 2 ? ['The rest is on your screen.'] : [])].map((text) => ({ text })));
          }
        }
        newTurn();
      }
      light();
    },
  };
}
