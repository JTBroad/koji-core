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

/** "Stop" said over Koji, alone or after a bit of Koji's own voice. Alone, "stop" always counts, even if Koji just used the word too; "quiet" or "wait" don't then ("Quiet night." is Koji). */
export function saidStop(heard: string, spoken: string[]): boolean {
  if (isHush(heard)) return words(heard).includes('stop') || !isEcho(heard, spoken);
  const w = words(heard);
  return !isEcho(heard, spoken) && w.some((_, i) => i > 0 && isHush(w.slice(i).join(' ')) && isEcho(w.slice(0, i).join(' '), spoken));
}

/** Only a murmur ("mm", "well"), not worth a message. "Mm-hmm", "uh-huh" and "okay" are answers, so they stay. */
export const isMurmur = (heard: string) => /^(m+|h+m+|u+h+|u+m+|e+r+m*|a+h+|o+h+|well|so|and)$/.test(words(heard).join(' '));

/** A word by its sound, so the ways speech-to-text spells a name still match: Koji, Cody, Goji, Kogi. */
const sound = (w: string) => w.replace(/^[cgq]/, 'k').replace(/(ie|ee|ey|y)$/, 'i').replace(/(dj|dg|d|g)(?=i$)/, 'j');

/** Was the agent called by its name? 'bare': only the name ("Hey Koji"), so what they want comes next. `spoken`: its own lines, back through the speakers, don't count. */
export function called(heard: string, name: string, spoken: string[] = []): 'no' | 'bare' | 'yes' {
  const w = words(heard), n = words(name).map(sound), rest = w.filter((x, i) => i > 1 || !/^(hey|hi|hello|yo|oh|ok|okay)$/.test(x));
  if (!n.length) return 'yes';
  const at = w.findIndex((_, i) => n.every((s, k) => sound(w[i + k] ?? '') === s)
    && !(spoken.length && isEcho(w.slice(Math.max(0, i - 2), i + n.length + 2).join(' '), spoken)));
  if (at >= 0) return rest.length === n.length ? 'bare' : 'yes';
  // Said alone, "Koji" also came back as these (tested with 12 made-up voices)
  return n.join('') === 'koji' && /^(code|cojing|coaching)$/.test(rest.join(' ')) ? 'bare' : 'no';
}

/** Koji's own sentences in front of yours, when it didn't wait for you to finish: dropped. */
export function afterEcho(heard: string, name: string, spoken: string[]): string {
  const s = heard.match(/[^.!?]+[.!?]*\s*/g) ?? [], from = s.findIndex((x) => !isEcho(x, spoken) || called(x, name, spoken) !== 'no');
  return from > 0 ? s.slice(from).join('').trim() : heard;
}

const THANKS = /^(.*?)(?:many )?(?:thanks|thank you|thankyou|thx)(?: (?:so much|very much|a lot|a bunch|again|for (?:that|this|everything|(?:the|your|all the|all your) help)))*((?: \||(?<!@.*) @| for now| thats (?:all|it)| bye| goodbye| good ?night| talk to you later| see you(?: later)?)*)$/;
const POLITE = /^(oh|ah|um+|uh+|hey|well|so|and|ok|okay|cool|great|awesome|perfect|excellent|amazing|wonderful|nice|sweet|good|alright|all right|right|got it|yeah|yes|yep|yup|no|nope|sure|love it|(it|that) works|(looks|sounds) good|will do|(thats|this is|its) (all|it|great|good|perfect|awesome|cool|nice)|(good|great|nice) (job|work)|[|@]|\s)*$/;

/** "Thanks, Koji" ends a talk. 'bye': nothing else in it, so nothing to send. 'send': it closes a request, or an answer (`asked`: Koji's last line was a question, so "yes, thanks" is one).
 *  With the name right after it, thanks always counts; without, only as its own part of the sentence ("Tell her thanks" doesn't). */
export function thanked(heard: string, name: string, asked = false): 'no' | 'bye' | 'send' {
  const w = heard.toLowerCase().replace(/[’']/g, '').match(/[\p{L}\p{N}]+|[.,!?;:]/gu)?.map((x) => (/^[.,!?;:]$/.test(x) ? '|' : x)) ?? [], n = words(name).map(sound), out: string[] = [];
  for (let i = 0; i < w.length; i++) {
    // The name, or what "Koji" at the end of a line can come back as
    if (n.length && n.every((s, k) => w[i + k] !== '|' && sound(w[i + k] ?? '') === s)) { out.push('@'); i += n.length - 1; }
    else out.push(n.join('') === 'koji' && /^(code|cojing|coaching)$/.test(w[i]) && /^(thanks|you|\|)$/.test(w[i - 1] ?? '') && w.slice(i + 1).every((x) => x === '|') ? '@' : w[i]);
  }
  const m = out.join(' ').match(THANKS);
  if (!m) return 'no';
  const before = m[1].trim(), polite = POLITE.test(before);
  if (before && !polite && !before.endsWith('|') && !m[2].includes('@')) return 'no';
  return polite && !(asked && /[^|@\s]/.test(before.replace(/\b(oh|ah|um+|uh+|hey|well)\b/g, ''))) ? 'bye' : 'send';
}

/** A talk, when only the name starts one: from then on the name isn't needed, until "thanks" or `ms` of quiet. Koji speaking opens it again, so its answer to a long job can get a plain "yes". */
export function talkTime(ms: number, now = Date.now) {
  let on = false, until = 0;
  return {
    heard: () => { on = true; until = now() + ms; },
    spoke: () => { if (on) until = now() + ms; },
    end: () => { on = false; },
    open: (speaking = false) => on && (speaking || now() < until),
  };
}

/** Ends in the middle of a thought ("and also the", "um"), whatever the voice sounded like. */
export const trailsOff = (heard: string) => !/\?\s*$/.test(heard) && /(^| )(and|but|or|so|because|cause|the|a|an|to|for|of|with|from|my|your|our|their|if|when|then|like|um+|uh+|er+|also|maybe|is|are|was|i|im|its|we|that the)$/.test(words(heard).join(' '));
