// Koji's speaking voice (voice mode and Read aloud): installs Phonon into state/voice/. Runs on this computer, free, English only.
// Needs Python 3.9 or newer. About 200 MB. Without it, Read aloud uses the browser's voice and the voice button stays hidden.
// Usage: node app/voice-out.mjs           install (skips if already there)
//        node app/voice-out.mjs check     is there a Python it can use? (exit 0 or 1)
//        node app/voice-out.mjs remove    delete it (stop the app first on Windows if it says a file is in use)
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
const DIR = path.join(HOME, 'state', 'voice'), READY = path.join(DIR, 'ready.json');
const PY = process.platform === 'win32' ? path.join(DIR, 'venv', 'Scripts', 'python.exe') : path.join(DIR, 'venv', 'bin', 'python');
const PTTS = 'ptts==0.10.2';
// The first one is the default. `helper`: offered to Koji for helpers, quotes and characters.
const VOICES = [
  { name: 'Preston', kind: 'man' }, { name: 'Easton', kind: 'man' }, { name: 'Micah', kind: 'man' }, { name: 'Trevor', kind: 'man' },
  { name: 'Russell', kind: 'man' }, { name: 'Miles', kind: 'man' }, { name: 'Sterling', kind: 'man', helper: true },
  { name: 'Harper', kind: 'woman', helper: true }, { name: 'Hadley', kind: 'woman' }, { name: 'Delia', kind: 'woman', helper: true },
  { name: 'Imogen', kind: 'British woman', helper: true }, { name: 'Edwin', kind: 'British man', helper: true },
];

// Started from the app (Status → Setup → Voice): stop when the app goes away, so two installs never overlap
if (process.env.VOICE_SETUP) process.stdin.on('end', () => process.exit(1)).resume();

if (process.argv[2] === 'remove') {
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log('Removed state/voice. Reload the chat page and the voice button is gone.');
  process.exit(0);
}
// ensurepip: Debian and Ubuntu ship Python without it, and then the install can't start
// The full paths are for a Python installed a minute ago: the running app doesn't see the new PATH yet.
const list = (dir) => { try { return fs.readdirSync(dir).filter((d) => /^Python3/i.test(d)).map((d) => [path.join(dir, d, 'python.exe')]); } catch { return []; } };
const { LOCALAPPDATA: local = '', ProgramFiles: programs = '' } = process.env;
const PLACES = process.platform === 'win32'
  ? [...(local ? [...list(path.join(local, 'Programs', 'Python')), [path.join(local, 'Python', 'bin', 'python.exe')]] : []), ...(programs ? list(programs) : [])]
  : [['/usr/local/bin/python3'], ['/opt/homebrew/bin/python3']];
const usable = (code) => [['python3'], ['python'], ['py', '-3'], ...PLACES].find(([c, ...a]) => spawnSync(c, [...a, '-c', code], { windowsHide: true }).status === 0);
const findPython = () => usable('import sys, venv, ensurepip; sys.exit(sys.version_info < (3, 9))');
if (process.argv[2] === 'check') process.exit(findPython() ? 0 : 1);
if (fs.existsSync(READY)) { console.log('Already installed: state/voice'); process.exit(0); }

let got = 0;
const step = (what, percent) => console.log(`${what} (${percent}%)`);
const run = (cmd, args) => new Promise((done) => {
  const c = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true, env: { ...process.env, HF_HOME: path.join(DIR, 'hf') } });
  c.stdout.setEncoding('utf8').on('data', (d) => {
    const n = d.split('ready: ').length - 1; // voice-worker.py says one per voice
    if (n) step('Getting the voices', 40 + Math.round((60 * (got += n)) / VOICES.length)); else process.stdout.write(d);
  });
  c.on('error', (e) => { console.error(e.message); done(false); });
  c.on('close', (code) => done(code === 0));
});
const python = findPython();
if (!python) {
  console.error(process.platform === 'linux' && usable('import sys; sys.exit(sys.version_info < (3, 9))')
    ? 'Python is here, but its venv part is missing. On Debian or Ubuntu: sudo apt install python3-venv'
    : 'Needs Python 3.9 or newer: https://www.python.org/downloads/');
  process.exit(1);
}
fs.mkdirSync(DIR, { recursive: true });
step('Setting up Python', 5);
const ok = await run(python[0], [...python.slice(1), '-m', 'venv', path.join(DIR, 'venv')])
  && (step('Getting the speech engine', 15), await run(PY, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '--only-binary', ':all:', PTTS]))
  && (step('Getting the voices', 40), await run(PY, [path.join(APP, 'voice-worker.py'), '--prepare', ...VOICES.map((v) => v.name)]));
if (!ok) { console.error('Install failed (see above). Run it again to retry.'); process.exit(1); }
fs.writeFileSync(READY, JSON.stringify({ voices: VOICES }, null, 2));
console.log('Installed state/voice. Reload the chat page to see the voice button.');
process.exit(0);
