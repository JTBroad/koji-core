// Chat's composer tools, shared by chat and the inbox item view: attach (button, paste, drop) and voice typing.
// Both write into the textarea that `text()` returns at the time, so a page that re-renders its composer keeps working.
import { toast } from './ui';

/** A line icon in chat's style (24px grid, 1.75 stroke). */
export const line = (d: string) => `<svg viewBox="0 0 24 24" class="size-4.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MIC = line('<rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" />');
const STOP = line('<rect x="6" y="6" width="12" height="12" rx="2" />');

/** For a page with several threads: `at` names the open one, `late` takes text that got ready after you left it. */
type Late = { at?: () => string; late?: (at: string, text: string) => void };

/** Put text at the cursor with a space on either side if needed, then grow the box. */
function insert(t: HTMLTextAreaElement, text: string, grow: () => void) {
  const a = t.selectionStart, b = t.selectionEnd;
  const before = t.value.slice(0, a), after = t.value.slice(b);
  const ins = (before && !/\s$/.test(before) ? ' ' : '') + text + (after && !/^\s/.test(after) ? ' ' : '');
  t.value = before + ins + after; t.selectionStart = t.selectionEnd = a + ins.length; grow(); t.focus();
}

/**
 * Attach, paste and drop: files upload to archive/uploads/<folder>/ and their paths go into the text as plain words,
 * so the harness sees the path. `target` gives the upload query ("chat=<id>" or "item=<slug>"), or null to cancel.
 * Limits: 20 MB a file, 10 files a message. A paste over 32 KB becomes a text file. Returns reset() for after a send.
 */
export function mountAttach(o: { button: HTMLElement; input: HTMLInputElement; drop: HTMLElement; text: () => HTMLTextAreaElement | null; target: () => Promise<string | null>; grow: () => void } & Late) {
  let attached = 0;
  async function attach(files: File[]) {
    if (!files.length) return;
    if (attached + files.length > 10) return toast('Up to 10 files per message');
    const big = files.find((f) => f.size > 20 * 1024 * 1024);
    if (big) return toast(`${big.name} is over 20 MB`);
    const at = o.at?.() ?? '';
    const q = await o.target();
    if (!q) return;
    const paths: string[] = [];
    for (const f of files) {
      const r = await fetch(`/api/uploads?${q}&name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { toast(j.error ?? `Could not upload ${f.name}`); continue; }
      paths.push(j.path); attached++;
    }
    if (paths.length && o.late && o.at?.() !== at) return o.late(at, paths.join(' ') + ' ');
    const t = o.text();
    if (paths.length && t) { t.value = (t.value && !/\s$/.test(t.value) ? t.value + ' ' : t.value) + paths.join(' ') + ' '; o.grow(); t.focus(); }
  }
  o.button.onclick = () => o.input.click();
  o.input.addEventListener('change', () => { attach([...(o.input.files ?? [])]); o.input.value = ''; });
  o.drop.addEventListener('paste', (e) => {
    if (e.target !== o.text()) return;
    const d = (e as ClipboardEvent).clipboardData;
    const files = [...(d?.files ?? [])];
    const text = d?.getData('text') ?? '';
    if (files.length) { e.preventDefault(); attach(files); }
    else if (text.length > 32 * 1024) { e.preventDefault(); attach([new File([text], 'pasted.txt', { type: 'text/plain' })]); }
  });
  o.drop.addEventListener('dragover', (e) => e.preventDefault());
  o.drop.addEventListener('drop', (e) => { const f = [...(e.dataTransfer?.files ?? [])]; if (f.length) { e.preventDefault(); attach(f); } });
  return { reset: () => { attached = 0; } };
}

// Voice typing: record, resample to 16 kHz mono in the browser, transcribe on the server (local Parakeet), insert at the cursor.
// Hidden unless the model is installed (node app/voice-model.mjs). The mic needs https or localhost.
let voiceReady: Promise<boolean> | null = null;
export async function toPcm16k(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer()).finally(() => ctx.close());
  const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
  const src = off.createBufferSource();
  src.buffer = decoded; src.connect(off.destination); src.start();
  return (await off.startRendering()).getChannelData(0);
}

/** While recording, the mic button carries data-rec, so a page can hold off re-rendering it. */
export function mountMic(o: { mic: HTMLElement; cancel: HTMLElement; text: () => HTMLTextAreaElement | null; grow: () => void } & Late) {
  const { mic, cancel } = o;
  mic.innerHTML = MIC;
  voiceReady ??= fetch('/api/transcribe').then((r) => r.json()).then((j) => !!j.ready && !!navigator.mediaDevices?.getUserMedia).catch(() => false);
  voiceReady.then((ok) => { if (ok) mic.classList.remove('hidden'); });
  let rec: MediaRecorder | null = null, chunks: Blob[] = [], discard = false, at = '';
  const state = (s: 'idle' | 'rec' | 'busy') => {
    mic.innerHTML = s === 'rec' ? STOP : s === 'busy' ? '…' : MIC;
    mic.classList.toggle('text-red-600', s === 'rec');
    mic.toggleAttribute('disabled', s === 'busy');
    mic.toggleAttribute('data-rec', s !== 'idle');
    mic.title = s === 'rec' ? 'Stop and type it' : s === 'busy' ? 'Transcribing…' : 'Voice typing: tap to start, tap again to stop';
    cancel.classList.toggle('hidden', s !== 'rec');
  };
  async function finish(blob: Blob) {
    state('busy');
    try {
      const r = await fetch('/api/transcribe', { method: 'POST', body: await toPcm16k(blob) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return toast(j.error ?? `Error ${r.status}`);
      if (!j.text) return toast('Didn’t catch anything');
      if (o.late && o.at?.() !== at) return o.late(at, j.text);
      const t = o.text();
      if (t) insert(t, j.text, o.grow);
    } catch (e) { toast(`Voice typing failed: ${(e as Error).message}`); }
    finally { state('idle'); }
  }
  mic.onclick = async () => {
    if (rec) return rec.stop();
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      rec = new MediaRecorder(media); chunks = []; discard = false; at = o.at?.() ?? '';
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => {
        media.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(chunks, { type: rec?.mimeType }); rec = null;
        if (discard) state('idle'); else finish(blob);
      };
      rec.start(); state('rec');
    } catch { toast('Microphone not available (allow it, and use https or localhost)'); }
  };
  cancel.onclick = () => { discard = true; rec?.stop(); };
}

/** The paperclip on the attach button. */
export const ATTACH_ICON = line('<path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l8-8" />');
