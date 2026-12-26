import { mask, isBroadcast } from './broadcast';
import { hush, say, unlock, voiceInfo } from './say';

// Read a reply aloud, in Koji's voice if one is installed (node app/voice-out.mjs), else in the browser's. No cost. Used by the chat page.

/** Markdown → text that sounds right spoken. Code and tables are skipped, not read symbol by symbol. */
export function speakable(md: string): string {
  const cleaned = md
    .replace(/```[\s\S]*?```/g, ' (code block skipped) ')
    .replace(/^\|.*\|\s*$/gm, '')                  // table rows
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')          // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')       // links keep their text
    .replace(/https?:\/\/\S+/g, 'a link')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*~]+/g, '')
    .replace(/(^|[\s([{"'])_+|_+(?=[\s)\]}",.:;!?]|$)/g, '$1') // keep underscores inside identifiers like file_name
    .replace(/\n{2,}/g, '\n')
    .trim();
  return isBroadcast() ? mask(cleaned) : cleaned;
}

/** Split into pieces of about 200 characters at sentence ends (or commas for very long sentences). Chrome cuts long utterances off after ~15 s. */
export function chunks(text: string, max = 200): string[] {
  const out: string[] = [];
  const push = (piece: string) => {
    const t = piece.trim();
    if (!t) return;
    if ((cur + ' ' + t).length > max && cur) { out.push(cur); cur = t; }
    else cur = cur ? `${cur} ${t}` : t;
  };
  let cur = '';
  for (const s of text.split(/(?<=[.!?:\n])\s+/)) {
    if (s.length > max) {
      for (const c of s.split(/(?<=,)\s+/)) push(c);
    } else push(s);
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const browserVoice = () => typeof window !== 'undefined' && 'speechSynthesis' in window;
export const canSpeak = () => browserVoice() || !!voiceInfo.voices.length;

/** Speak `md`. Calls `onEnd` once, when it finishes or is stopped. */
export function speak(md: string, onEnd: () => void) {
  stop();
  const parts = chunks(speakable(md));
  if (voiceInfo.voices.length && parts.length) { unlock(); return say(parts.map((text) => ({ text })), onEnd); }
  parts.forEach((p, n) => {
    const u = new SpeechSynthesisUtterance(p);
    u.rate = voiceInfo.speed;
    if (n === parts.length - 1) u.onend = u.onerror = () => onEnd();
    speechSynthesis.speak(u); // queued: the browser plays them in order
  });
  if (!parts.length) onEnd();
}

export function stop() { hush(); if (browserVoice()) speechSynthesis.cancel(); }
