// Hands-free voice mode: what to make of the words the mic picked up. No imports, so the test can run it (app/say-test.mjs).
const words = (s: string) => s.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Koji's own voice, back through the speakers: nearly all the words, in order, are in what it was just saying. */
export function isEcho(heard: string, spoken: string[]): boolean {
  const h = words(heard), s = words(spoken.join(' '));
  if (!h.length) return true;
  // Longest run of words in the same order in both; the mic mishears a few
  let row = new Array<number>(s.length + 1).fill(0);
  for (const w of h) { const next = [0]; s.forEach((v, j) => next.push(v === w ? row[j] + 1 : Math.max(row[j + 1], next[j]))); row = next; }
  // A few words are only an echo when they come right after each other in the line
  return h.length < 4 ? ` ${s.join(' ')} `.includes(` ${h.join(' ')} `) : row[s.length] / h.length >= 0.7;
}

/** Said over Koji to make it stop, not a message to send. */
export const isHush = (heard: string) => /^((ok(ay)?|hey|koji|co(dy|de|j|ji|jing|gi)|kodi|please|just|no) )*(stop( (talking|it|that|there))?|wait( a (second|minute|sec))?|hold on( a (second|minute|sec))?|hang on|pause|quiet|be quiet|shush|shh+|enough|thats enough|never ?mind)( (koji|please|now|thanks))*$/.test(words(heard).join(' '));

/** "Stop" said over Koji, alone or after a bit of Koji's own voice. Alone it always counts, even if Koji just used the word too. */
export function saidStop(heard: string, spoken: string[]): boolean {
  if (isHush(heard)) return true;
  const w = words(heard);
  return !isEcho(heard, spoken) && w.some((_, i) => i > 0 && isHush(w.slice(i).join(' ')) && isEcho(w.slice(0, i).join(' '), spoken));
}

/** Only a murmur ("mm", "well"), not worth a message. "Mm-hmm", "uh-huh" and "okay" are answers, so they stay. */
export const isMurmur = (heard: string) => /^(m+|h+m+|u+h+|u+m+|e+r+m*|a+h+|o+h+|well|so|and)$/.test(words(heard).join(' '));

/** Ends in the middle of a thought ("and also the", "um"), whatever the voice sounded like. */
export const trailsOff = (heard: string) => !/\?\s*$/.test(heard) && /(^| )(and|but|or|so|because|cause|the|a|an|to|for|of|with|from|my|your|our|their|if|when|then|like|um+|uh+|er+|also|maybe|is|are|was|i|im|its|we|that the)$/.test(words(heard).join(' '));
