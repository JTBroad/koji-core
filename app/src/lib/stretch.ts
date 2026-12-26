// Talking faster or slower without changing the pitch, and cutting the dead air the voice leaves around each sentence.
// Plain math on samples, no browser needed. Used by scripts/say.ts; test: app/say-test.mjs.

/** The speeds to choose from. 1 = as the voice was recorded. */
export const SPEEDS = [0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
export const DEFAULT_SPEED = 1.1;

const LOUD = 0.012, LEAD = 0.06, TAIL = 0.22; // Phonon leaves 0.1 s before a sentence and 0.55 to 0.9 s after it
/** Cut the quiet at both ends, keeping a natural breath (seconds above) between sentences. */
export function trim(x: Float32Array, rate: number): Float32Array {
  let a = 0, z = x.length - 1;
  while (a < x.length && Math.abs(x[a]) < LOUD) a++;
  if (a === x.length) return x; // nothing but quiet: leave it
  while (Math.abs(x[z]) < LOUD) z--;
  return x.subarray(Math.max(0, a - Math.round(LEAD * rate)), Math.min(x.length, z + 1 + Math.round(TAIL * rate)));
}

/** `speed` times as fast at the same pitch (WSOLA): overlapping 30 ms slices, each slid up to 8 ms to where it lines up best. */
export function stretch(x: Float32Array, rate: number, speed: number): Float32Array {
  const hop = Math.round(rate * 0.015), size = hop * 2, slide = Math.round(rate * 0.008), step = Math.max(1, Math.round(rate / 12000));
  if (speed === 1 || x.length < size * 2) return x;
  const len = Math.round(x.length / speed), out = new Float32Array(len + size);
  const win = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / hop));
  const at = (i: number) => (i < x.length ? x[i] : 0);
  for (let i = 0; i < hop; i++) out[i] = x[i] * (1 - win[i]); // the first slice only fades in, so start with its other half
  let prev = 0;
  for (let o = 0; o < len; o += hop) {
    let from = Math.min(Math.round(o * speed), x.length - 1);
    if (o) {
      const want = prev + hop; // what would have come next, untouched
      let best = -Infinity, pick = from;
      for (let s = Math.max(0, from - slide); s <= from + slide; s += step) {
        let dot = 0, e = 1e-9;
        for (let i = 0; i < hop; i += step) { const v = at(s + i); dot += v * at(want + i); e += v * v; }
        const score = dot / Math.sqrt(e);
        if (score > best) { best = score; pick = s; }
      }
      from = pick;
    }
    for (let i = 0; i < size; i++) out[o + i] += at(from + i) * win[i];
    prev = from;
  }
  return out.subarray(0, len);
}
