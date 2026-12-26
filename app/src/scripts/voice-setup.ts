// Status → Setup → Voice: what voice needs, one button to get it, and Remove for each part. Talks to /api/voice-setup.
import { copyAgentPrompt, promptButton } from './agent-prompt';
import { voicePickers, warm } from './say';
import { mountTeachName } from './teach-name';
import { $, AGENT, esc, postJson } from './ui';

type Part = 'ears' | 'voice';
type Setup = {
  ears: boolean; voice: boolean; python: boolean; earsPackage: boolean; platform: string;
  busy: { part: Part; action: 'install' | 'remove'; note: string; percent: number | null } | null;
  failed: { part: Part; text: string } | null;
};
const NAME: Record<Part, string> = { ears: 'Listening', voice: 'Speaking' };
const ABOUT: Record<Part, string> = { ears: 'Turns what you say into text, with Parakeet. About 500 MB.', voice: `${AGENT}'s own voice, by Phonon. English only. About 200 MB.` };
const SIZE: Record<Part, number> = { ears: 500, voice: 200 };

export function mountVoiceSetup() {
  const top = $('voice-top'), parts = $('voice-parts'), fold = $('voice-fold') as HTMLDetailsElement;
  let s: Setup | null = null, timer: ReturnType<typeof setTimeout> | undefined, picks: (() => void) | null = null, first = true, teach = false;
  const canMic = !!navigator.mediaDevices?.getUserMedia; // browsers only give the mic to https and to this same computer

  const row = (title: string, help: string, right = '') =>
    `<div class="set-row"><div class="min-w-0 flex-1">${title}<div class="set-help">${help}</div></div><div class="flex shrink-0 items-center gap-3">${right}</div></div>`;
  const button = (act: string, label: string, main = false) => `<button type="button" data-voice="${act}" class="${main ? 'btn btn-primary' : 'quiet-btn'}">${label}</button>`;
  const python = () => s!.platform === 'linux'
    ? 'Needs Python 3.9 or newer first, with its venv part. On Debian or Ubuntu: <code>sudo apt install python3-venv</code>. Then press Check again.'
    : 'Needs Python 3.9 or newer first. <a class="underline" href="https://www.python.org/downloads/" target="_blank" rel="noopener">Get Python</a>, then press Check again.';

  function headline(): string {
    const { busy, failed } = s!, missing = (['ears', 'voice'] as Part[]).filter((p) => !s![p]);
    if (busy) {
      const pct = busy.percent ?? 0;
      return `<div class="px-4 py-3 text-sm" role="status"><div class="flex items-center gap-3"><div class="min-w-0 flex-1">${busy.action === 'remove' ? 'Removing' : 'Installing'} ${NAME[busy.part].toLowerCase()}<div class="set-help">${esc(busy.note)}${busy.percent === null ? '…' : ` · ${pct}%`}. You can leave this page.</div></div>${busy.action === 'install' ? button('cancel', 'Stop') : ''}</div>
        ${busy.action === 'install' ? `<span class="meter"><span class="bg-amber-500" style="width:${pct}%"></span></span>` : ''}</div>`;
    }
    const oops = failed ? `<div class="space-y-2 px-4 py-3 text-sm" role="alert"><div class="flex items-center gap-3"><span class="min-w-0 flex-1">${NAME[failed.part]} didn't finish</span>${promptButton('data-voice="prompt"')}</div><pre class="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-stone-100 p-3 text-xs dark:bg-stone-950">${esc(failed.text)}</pre></div>` : '';
    const mic = canMic ? '' : row('This address can\'t use the mic', `Browsers only allow it over https, or on the computer ${AGENT} runs on. Open ${AGENT} at its https address to talk here.`);
    const pack = s!.earsPackage ? '' : row('A piece of the app is missing', 'Listening needs it. Run <code>npm install</code> in the <code>app</code> folder, then <code>node app/up.mjs</code>.');
    if (!missing.length) return oops + pack + mic + (pack || mic ? '' : row('Voice is ready', 'Open a chat and tap the wave button by the message box.', '<a class="quiet-btn" href="/chat">Open chat</a>'));
    const now = missing.filter((p) => p !== 'voice' || s!.python); // what can be installed as things stand
    const waits = missing.includes('voice') && !s!.python;
    const mb = now.reduce((n, p) => n + SIZE[p], 0);
    return oops + pack
      + (now.length ? row(`Talk to ${AGENT}`, `Talk instead of type, and hear the answers. It runs on ${AGENT}'s own computer, at no extra cost. About ${mb} MB${waits ? ' for the listening part' : ''}.`, button('install', failed ? 'Try again' : 'Install', true)) : '')
      + (waits ? row(`${AGENT}'s voice`, python(), button('check', 'Check again')) : '') + mic;
  }

  function paint() {
    if (!s) return;
    top.innerHTML = headline();
    top.className = 'divide-y divide-stone-200 dark:divide-stone-800';
    parts.innerHTML = (['ears', 'voice'] as Part[]).map((p) => row(NAME[p], ABOUT[p],
      s!.busy ? '' : s![p] ? button(`remove:${p}`, 'Remove') : p === 'voice' && !s!.python ? '<span class="text-xs text-stone-500">Needs Python</span>' : button(`install:${p}`, 'Install'))).join('');
    $('voice-set').classList.toggle('hidden', !s.voice);
    if (s.voice && !picks) void warm().then(() => { picks = voicePickers($('set-voice') as HTMLSelectElement, $('set-speed') as HTMLSelectElement); if (s?.ears && canMic && !teach) { teach = true; mountTeachName(); } });
    if (!s.voice) picks = null;
    if (first) { first = false; if (location.hash === '#voice') $('voice').scrollIntoView({ block: 'start' }); }
  }

  async function load() {
    clearTimeout(timer);
    const r = await fetch('/api/voice-setup').catch(() => null);
    if (r?.ok) { s = await r.json(); paint(); }
    if (!r?.ok && !s) return;
    if (s?.busy) timer = setTimeout(load, 1500); // also rides out an app restart
  }

  const act = async (e: Event) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-voice]');
    if (!b || !s) return;
    const [what, part] = b.dataset.voice!.split(':') as [string, Part | undefined];
    if (what === 'prompt') return copyAgentPrompt({ what: `Installing voice (${NAME[s.failed!.part].toLowerCase()}) failed`, error: s.failed!.text, look: ['app/src/lib/voice-setup.ts', s.failed!.part === 'ears' ? 'app/voice-model.mjs' : 'app/voice-out.mjs'] });
    if (what === 'remove' && !confirm(`Remove ${NAME[part!].toLowerCase()}? Voice mode goes away until you install it again.`)) return;
    b.disabled = true;
    if (what === 'cancel') await postJson('/api/voice-setup', { action: 'cancel' });
    else if (what !== 'check') await postJson('/api/voice-setup', { action: what, parts: part ? [part] : (['ears', ...(s.python ? ['voice'] : [])]) });
    await load();
    b.disabled = false;
  };
  top.onclick = parts.onclick = act;
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void load(); });
  fold.open = false;
  void load();
}
