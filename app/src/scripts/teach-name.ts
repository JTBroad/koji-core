// Status → Setup → Voice: teach the agent its name. The user reads three short lines, and what the mic wrote instead of the name is kept
// (PUT /api/say heardAs), so Say "<name>" in voice mode works for any name and accent. Same open mic as voice mode (ears.ts).
import { misheard, TEACH } from '../lib/heard';
import { openEars, type Ears } from './ears';
import { hush, voiceInfo } from './say';
import { $, AGENT, esc, toast } from './ui';

const TRIES = 3, QUIET_MS = 45_000; // tries per line; how long to wait for someone to read it

export function mountTeachName() {
  const el = $('voice-name');
  let ears: Ears | null = null, on = false, turn = 0, at = 0, tries = 0, note = '', found: string[] = [], good = 0, quiet: ReturnType<typeof setTimeout> | undefined;
  const learned = () => voiceInfo.heardAs ?? [], line = () => TEACH[at].replace('{n}', AGENT);

  function paint() {
    el.classList.remove('hidden');
    el.innerHTML = on
      ? `<div class="min-w-0 flex-1" role="status"><span class="font-medium">Say: “${esc(line())}”</span><div class="set-help">${ears ? `Line ${at + 1} of ${TEACH.length}.` : 'Turning the mic on…'} ${esc(note)}</div></div><button type="button" data-name="stop" class="quiet-btn">Stop</button>`
      : `<div class="min-w-0 flex-1">Teach ${esc(AGENT)} its name<div class="set-help">${esc(note) || `Read three short lines out loud, so Say “${esc(AGENT)}” in a chat knows how you say it.`}</div>
        ${learned().length ? `<div class="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-stone-500">Also answers to ${learned().map((w) => `<button type="button" data-name="drop" data-word="${esc(w)}" title="Forget “${esc(w)}”" aria-label="Forget “${esc(w)}”" class="rounded-md bg-stone-100 px-2 py-1 text-stone-700 hover:bg-stone-200 pointer-coarse:py-2 dark:bg-stone-800 dark:text-stone-200 dark:hover:bg-stone-700">${esc(w)} ×</button>`).join('')}</div>` : ''}</div>
        <button type="button" data-name="start" class="quiet-btn">${learned().length ? 'Teach again' : 'Start'}</button>`;
  }
  async function save(as: string[]) {
    const r = await fetch('/api/say', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ heardAs: as }) }).catch(() => null);
    if (!r?.ok) { toast('Could not save that'); return false; }
    voiceInfo.heardAs = as;
    return true;
  }
  function stop(why = '') {
    turn++; on = false; note = why; clearTimeout(quiet);
    ears?.close(); ears = null;
    paint();
  }
  const waitQuietly = () => { clearTimeout(quiet); quiet = setTimeout(() => stop('I didn’t hear anything, so I turned the mic off.'), QUIET_MS); };

  async function finish() {
    const fresh = [...new Set(found)].filter((w) => !learned().includes(w)), got = good, all = [...learned(), ...fresh].slice(-20);
    stop();
    if (fresh.length && !(await save(all))) return;
    note = fresh.length ? `Done. ${AGENT} now answers to ${fresh.map((w) => `“${w}”`).join(' and ')} too.`
      : got ? `Done. The mic gets “${AGENT}” right, so there was nothing to learn.` : `The mic couldn’t make out “${AGENT}”. Try again closer to it, or somewhere quieter.`;
    paint();
  }
  function heard(text: string) {
    if (!on) return;
    waitQuietly();
    const m = misheard(text, [AGENT, ...learned(), ...found], TEACH[at]);
    if (m === null && ++tries < TRIES) { note = `I heard “${text}”. Once more, please.`; return paint(); }
    if (m !== null) { good++; if (m) found.push(m); }
    note = m === null ? 'Let’s skip that one.' : m ? `I heard “${m}”, and I’ll remember it.` : 'Got it.';
    tries = 0; at++;
    if (at >= TEACH.length) return void finish();
    paint();
  }
  async function start() {
    const my = ++turn;
    hush(); on = true; at = tries = good = 0; found = []; note = ''; paint();
    void fetch('/api/turn?warm');
    try {
      const e = await openEars({
        speaking: () => false, spoken: () => [], names: () => [AGENT], strict: () => false, patient: () => false, called: () => 'yes', clean: (t) => t,
        maybe: () => {}, voice: waitQuietly, nothing: () => {}, name: () => {}, stop: () => {},
        words: heard, idle: () => stop(), trouble: (why) => { if (on) { note = `I couldn’t hear that: ${why}`; paint(); } },
      });
      if (my !== turn) return e.close(); // stopped while the browser asked
      ears = e; waitQuietly(); paint();
    } catch { if (my === turn) stop('Microphone not available. Allow it for this page, then try again.'); }
  }

  el.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-name]');
    if (b?.dataset.name === 'start') void start();
    else if (b?.dataset.name === 'stop') stop();
    else if (b?.dataset.name === 'drop') void save(learned().filter((w) => w !== b.dataset.word)).then(() => { note = ''; paint(); });
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && on) stop('Stopped, because you left the page.'); });
  paint();
}
