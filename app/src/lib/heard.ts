// Hands-free voice mode: what to make of the words the mic picked up. No imports, so the test can run it (app/say-test.mjs).
// Accents go, on both sides: speech-to-text writes "Zoe" for Zoë.
const FLAT: Record<string, string> = { ø: 'o', æ: 'ae', œ: 'oe', ß: 'ss', ł: 'l', đ: 'd', ð: 'd', þ: 'th' };
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f’']/g, '').normalize('NFC').toLowerCase().replace(/[øæœßłđðþ]/g, (c) => FLAT[c]);
const words = (s: string) => plain(s).match(/[\p{L}\p{N}]+/gu) ?? [];

// The agent's name. Everything here works from the name it was given (AGENT), plus the ways this mic has misheard it, saved when the
// user taught it (scripts/teach-name.ts). Nothing about one name may leak into another: Koji's own mishearings are only for a Koji.
/** The name first, then the learned spellings. */
export type Names = string | string[];
/** A word by its sound, so spellings that are said the same match: Max and Macs, Wren and Ren, Andy and Andie. */
const sound = (w: string) => w.replace(/^wr/, 'r').replace(/^kn/, 'n').replace(/ph/g, 'f').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/[cq]/g, 'k')
  .replace(/ei/g, 'ai').replace(/(ie|ee|ey|y)$/, 'i').replace(/(\p{L})\1+/gu, '$1');
/** Only its consonants count, with one letter for any vowels: Echo, Iko and Eiko are one, and so are Ewan and Owen. Used once the user has taught the name, so a Luna doesn't answer to Lena. */
const bones = (w: string) => sound(w).replace(/(?<=.)h/g, '').replace(/(?<=..[^aeiouy])e$/, '').replace(/[aeiouy]+/g, 'a');
/** Said all day, so never a spelling of the name. */
const ALL_DAY = /^(hey|hi|hello|yo|oh|ok|okay|yes|yeah|yep|yup|no|nope|sure|right|alright|good|great|cool|nice|fine|what|who|where|when|why|how|which|you|me|he|she|we|they|it|this|that|here|there|now|then|please|sorry|bye|go|see|do|not|done|and|the|so|too|to|thanks|one|two|three|\p{L})$/u;
/** Known mishearings. `sure`: as good as the name. `maybe`: a real word, so only when it's clearly a call (tested with 12 made-up voices). `bye`: too common for that, so only as the last word after thanks ("Thanks, City." was real). */
const KNOWN: Record<string, { sure: string[]; maybe: string[]; bye: string[] }> = {
  koji: { sure: ['coj', ...['k', 'g'].flatMap((a) => ['j', 'dj', 'dg', 'd', 'g'].map((b) => `${a}o${b}i`))], maybe: ['code', 'cojing', 'coaching'], bye: ['city'] },
};
/** Names that are also everyday words ("Are we free on Friday?"): only when it's clearly a call. */
const EVERYDAY = new Set(('monday tuesday wednesday thursday friday saturday sunday april may june august summer autumn winter dawn sunny sky star sun moon storm rain river ocean ' +
  'echo sage hope joy grace faith will mark bill max ray rose lily ivy daisy violet ruby pearl amber jade olive ginger pepper basil cookie biscuit honey bear fox wolf robin jay art rob pat ' +
  'jack frank rich drew chase hunter scout ghost shadow angel ace chip chief boss coach doc buddy pal friend computer assistant helper home house butler bot robot pixel spark bolt dash ' +
  'pilot captain major king queen prince duke earl baron genius brain mind memory compass magic lucky happy').split(' '));

type Tok = { w: string; src: string[] }; // w: a word, "," or "." for a pause, "@" for the name
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
function spellings(names: Names) {
  const [name = '', ...learned] = typeof names === 'string' ? [names] : names, by = (s: string) => words(s).map(sound), n = by(name), k = KNOWN[words(name).join(' ')], daily = EVERYDAY.has(words(name).join(' '));
  const soft = learned.length ? new Set([name, ...learned].map(words).filter((x) => x.length === 1).map((x) => bones(x[0])).filter((x) => x.length > 2)) : new Set<string>();
  return { soft, bye: k?.bye ?? [], sure: [...(daily ? [] : [n]), ...(k?.sure ?? []).map(by)].filter((x) => x.length), maybe: [...(daily ? [n] : []), ...[...learned, ...(k?.maybe ?? [])].map(by)].filter((x) => x.length).sort((a, b) => b.length - a.length) };
}
/** What was heard, with the name marked. A `maybe` only counts where a name goes in a call: "Hey Echo, …", "Echo, …", "…, Echo?", "Thanks, Echo". `loose`: anywhere. */
function marked(heard: string, names: Names, loose = false): Tok[] {
  const raw = (plain(heard).match(/[\p{L}\p{N}]+|[.,!?;:]/gu) ?? []).map((x) => (/[,;:]/.test(x) ? ',' : /[.!?]/.test(x) ? '.' : x)), { sure, maybe, soft, bye } = spellings(names), out: Tok[] = [];
  /** Where these words end if they start at i, or 0. A period inside is fine: "Mr. Robot". */
  const ends = (i: number, n: string[]) => { for (let k = 0; k < n.length; k++, i++) { if (k && raw[i] === '.') i++; if (!/[\p{L}\p{N}]/u.test(raw[i] ?? '') || sound(raw[i]) !== n[k]) return 0; } return i; };
  const call = (i: number, end: number) => {
    const before = raw[i - 1], after = raw[end];
    if (/^(hey|hi|hello|yo)$/.test(before ?? '')) return true;
    if (after && !/^[.,]$/.test(after)) return false;
    if (!before || before === '.' || /^(ok|okay|thanks|thx)$/.test(before) || (before === 'you' && raw[i - 2] === 'thank')) return true;
    // Between commas it could be a list ("Thursday, Friday, or"), so only near the start: "All right, Echo, …"
    return before === ',' && (after !== ',' || raw.slice(raw.lastIndexOf('.', i) + 1, i - 1).length <= 2);
  };
  for (let i = 0; i < raw.length;) {
    let end = Math.max(0, ...sure.map((n) => ends(i, n)));
    for (const n of maybe) { const e = ends(i, n); if (e > end && (loose || call(i, e))) end = e; }
    if (!end && soft.size && /[\p{L}\p{N}]/u.test(raw[i]) && !ALL_DAY.test(raw[i]) && soft.has(bones(raw[i])) && ((loose && !i) || call(i, i + 1))) end = i + 1;
    if (!end && bye.includes(raw[i]) && (raw[i + 1] ?? '.') === '.' && /(^| )(thanks|thx|thank you)( ,)?$/.test(raw.slice(0, i).join(' '))) end = i + 1;
    out.push({ w: end ? '@' : raw[i], src: raw.slice(i, end || i + 1).filter((x) => !/^[.,]$/.test(x)) });
    i = end || i + 1;
  }
  return out;
}
const HELLO = /^(hey|hi|hello|yo|oh|ok|okay)$/;

/** What the user reads out to teach the name. Real sentences: the mic hears a name differently inside one ("Aiko" alone is Iko, after "hey" it's Echo). */
export const TEACH = ['Hey {n}.', '{n}, what’s the weather today?', 'Can you help me, {n}?'];

/** One of those (`line`) was said: '' when the name was heard right, the spelling to remember when not, null when it's no use (a different sentence, or a word that's said all day). */
export function misheard(heard: string, names: Names, line = '{n}'): string | null {
  const all = words(heard), [before, after] = line.split('{n}').map(words), name = typeof names === 'string' ? names : names[0] ?? '';
  if (!same(all.slice(0, before.length), before) || (after.length && !same(all.slice(-after.length), after))) return null;
  const w = all.slice(before.length, all.length - after.length);
  while (HELLO.test(w[0] ?? '')) w.shift();
  if (!w.length) return null;
  const { sure, maybe } = spellings(names), s = w.map(sound);
  if ([...sure, ...maybe].some((n) => same(n, s))) return '';
  const t = w.join(' ');
  if (w.length > words(name).length + 1 || t.length > 30 || isMurmur(t) || isHush(t) || trailsOff(t)) return null;
  return ALL_DAY.test(t) ? null : t;
}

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

/** Said over Koji to make it stop, not a message to send. The agent's name can be in it: "Max, stop". */
export const isHush = (heard: string, names: Names = []) => /^((ok(ay)?|hey|please|just|no) )*(stop( (talking|it|that|there))?|wait( a (second|minute|sec))?|hold on( a (second|minute|sec))?|hang on|pause|quiet|be quiet|shush|shh+|enough|thats enough|never ?mind)( (please|now|thanks))*$/.test(marked(heard, names, true).filter((t) => !/^[@.,]$/.test(t.w)).map((t) => t.w).join(' '));

/** "Stop" said over Koji, alone or after a bit of Koji's own voice. Alone, "stop" always counts, even if Koji just used the word too; "quiet" or "wait" don't then ("Quiet night." is Koji). */
export function saidStop(heard: string, spoken: string[], names: Names = []): boolean {
  if (isHush(heard, names)) return words(heard).includes('stop') || !isEcho(heard, spoken);
  const w = words(heard);
  return !isEcho(heard, spoken) && w.some((_, i) => i > 0 && isHush(w.slice(i).join(' '), names) && isEcho(w.slice(0, i).join(' '), spoken));
}

/** Only a murmur ("mm", "well"), not worth a message. "Mm-hmm", "uh-huh" and "okay" are answers, so they stay. */
export const isMurmur = (heard: string) => /^(m+|h+m+|u+h+|u+m+|e+r+m*|a+h+|o+h+|well|so|and)$/.test(words(heard).join(' '));

/** Was the agent called by its name? 'bare': only the name ("Hey Koji"), so what they want comes next. `spoken`: its own lines, back through the speakers, don't count. */
export function called(heard: string, names: Names, spoken: string[] = []): 'no' | 'bare' | 'yes' {
  const t = marked(heard, names).filter((x) => !/^[.,]$/.test(x.w));
  const mine = t.some((x, i) => x.w === '@' && !(spoken.length && isEcho(t.slice(Math.max(0, i - 2), i + 3).flatMap((y) => y.src).join(' '), spoken)));
  return !mine ? 'no' : t.every((x, i) => x.w === '@' || (i < 2 && HELLO.test(x.w))) ? 'bare' : 'yes';
}

/** Koji's own sentences in front of yours, when it didn't wait for you to finish: dropped. */
export function afterEcho(heard: string, names: Names, spoken: string[]): string {
  const s = heard.match(/[^.!?]+[.!?]*\s*/g) ?? [], from = s.findIndex((x) => !isEcho(x, spoken) || called(x, names, spoken) !== 'no');
  return from > 0 ? s.slice(from).join('').trim() : heard;
}

const THANKS = /^(.*?)(?:many )?(?:thanks|thank you|thankyou|thx)(?: (?:so much|very much|a lot|a bunch|again|for (?:that|this|everything|(?:the|your|all the|all your) help)))*((?: \||(?<!@.*) @| for now| thats (?:all|it)| bye| goodbye| good ?night| talk to you later| see you(?: later)?)*)$/;
const POLITE = /^(oh|ah|um+|uh+|hey|well|so|and|ok|okay|cool|great|awesome|perfect|excellent|amazing|wonderful|nice|sweet|good|alright|all right|right|got it|yeah|yes|yep|yup|no|nope|sure|love it|(it|that) works|(looks|sounds) good|will do|(thats|this is|its) (all|it|great|good|perfect|awesome|cool|nice)|(good|great|nice) (job|work)|[|@]|\s)*$/;

/** "Thanks, Koji" ends a talk. 'bye': nothing else in it, so nothing to send. 'send': it closes a request, or an answer (`asked`: Koji's last line was a question, so "yes, thanks" is one).
 *  With the name right after it, thanks always counts; without, only as its own part of the sentence ("Tell her thanks" doesn't). */
export function thanked(heard: string, names: Names, asked = false): 'no' | 'bye' | 'send' {
  const m = marked(heard, names).map((t) => (/^[.,]$/.test(t.w) ? '|' : t.w)).join(' ').match(THANKS);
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
