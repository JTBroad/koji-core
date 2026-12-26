// Voice mode's text: which parts of a reply are said out loud. Shared by the server and the page, no imports.
// Koji writes them as <say>…</say> or <say voice="Harper">…</say> (VOICE_NOTE in lib/tts.ts); nobody ever sees the tags.

export interface Line { text: string; voice?: string }

// Not right after a backtick that opens code: a reply that explains the tag isn't speech.
const TAG = /(?<!(?:^|[\s(])`)<say(?:\s+voice="?([\w-]+)"?)?\s*>/g;
const line = (text: string, voice?: string): Line => ({ text, ...(voice ? { voice } : {}) });

/** Every spoken part, and the text without them. A part whose closing tag is missing ends at the first blank line. */
function cut(text: string, live = false): { parts: (Line & { open?: boolean })[]; rest: string } {
  const parts: (Line & { open?: boolean })[] = [];
  let rest = '', at = 0;
  TAG.lastIndex = 0;
  for (let m = TAG.exec(text); m; m = TAG.exec(text)) {
    rest += text.slice(at, m.index);
    const from = m.index + m[0].length;
    TAG.lastIndex = from;
    const next = TAG.exec(text)?.index ?? text.length;
    const close = text.indexOf('</say>', from);
    const blank = text.slice(from, next).search(/\n\s*\n/);
    const closed = close >= 0 && close < next;
    const end = closed ? close : live ? next : blank >= 0 ? from + blank : next;
    parts.push({ ...line(text.slice(from, end), m[1]), ...(!closed && end === text.length ? { open: true } : {}) });
    at = TAG.lastIndex = closed ? close + 6 : end;
  }
  return { parts, rest: rest + text.slice(at) };
}

/** A finished reply, split: what was said, and the clean text to keep (the spoken part first, then the details). */
export function splitSaid(text: string): { said: Line[]; text: string } {
  const { parts, rest } = cut(text);
  const said = parts.map((p) => line(p.text.replace(/\s+/g, ' ').trim(), p.voice)).filter((p) => p.text);
  return said.length ? { said, text: [...said.map((p) => p.text), rest.trim()].filter(Boolean).join('\n\n') } : { said, text };
}

/** The details under the spoken part of a text made by splitSaid. */
export function detailsOf(text: string, said: Line[]): string {
  const top = said.map((p) => p.text).join('\n\n');
  return text.startsWith(top) ? text.slice(top.length).trim() : text;
}

/** Streaming text as shown while it's written: without the tags, or the start of one at the end. */
export const hideTags = (text: string) => text.replace(TAG, '').replace(/(?<!`)<\/say>\s*/g, '\n\n').replace(/<\/?s?a?y?(\s[^<>\n]*)?$/, '').trimStart();

/** Whole sentences, each at least `min` characters so a lone "Sure!" isn't said as its own clip. `open`: more text may follow,
 *  so an unfinished end is left out. Adding text never changes the sentences already returned. */
export function sentences(text: string, open = false, min = 25): string[] {
  const out: string[] = [];
  let cur = '';
  const pieces = text.split(/(?<=[.!?…]["”’)]?)\s+(?=\S)|\n+/);
  pieces.forEach((p, i) => {
    const t = p.replace(/\s+/g, ' ').trim();
    if (!t) return;
    cur = cur ? `${cur} ${t}` : t;
    if (open && i === pieces.length - 1) return;
    if (cur.length >= min) { out.push(cur); cur = ''; }
  });
  if (!open && cur) out.push(cur);
  return out;
}

/** The sentences that can be said so far in a reply still being written. */
export const liveLines = (text: string): Line[] =>
  cut(text, true).parts.flatMap((p) => sentences(p.text.replace(/\s+/g, ' '), p.open).map((s) => line(s, p.voice)));

export const lineKey = (l: Line) => `${l.voice ?? ''}|${l.text}`;
