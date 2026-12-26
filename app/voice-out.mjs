// Koji's speaking voice (voice mode and Read aloud): installs Phonon into state/voice/. Runs on this computer, free, English only.
// Needs Python 3.9 or newer. About 200 MB. Without it, Read aloud uses the browser's voice and the voice button stays hidden.
// Usage: node app/voice-out.mjs           install (skips if already there)
//        node app/voice-out.mjs remove    delete it (stop the app first on Windows if it says a file is in use)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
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

if (process.argv[2] === 'remove') {
  fs.rmSync(DIR, { recursive: true, force: true });
  console.log('Removed state/voice. Reload the chat page and the voice button is gone.');
  process.exit(0);
}
if (fs.existsSync(READY)) { console.log('Already installed: state/voice'); process.exit(0); }

const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', env: { ...process.env, HF_HOME: path.join(DIR, 'hf') } }).status === 0;
const python = [['python3'], ['python'], ['py', '-3']].find(([c, ...a]) => spawnSync(c, [...a, '-c', 'import sys; sys.exit(sys.version_info < (3, 9))']).status === 0);
if (!python) { console.error('Needs Python 3.9 or newer: https://www.python.org/downloads/'); process.exit(1); }
fs.mkdirSync(DIR, { recursive: true });
const ok = run(python[0], [...python.slice(1), '-m', 'venv', path.join(DIR, 'venv')])
  && run(PY, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '--only-binary', ':all:', PTTS])
  && run(PY, [path.join(APP, 'voice-worker.py'), '--prepare', ...VOICES.map((v) => v.name)]);
if (!ok) { console.error('Install failed (see above). Run it again to retry.'); process.exit(1); }
fs.writeFileSync(READY, JSON.stringify({ voices: VOICES }, null, 2));
console.log('Installed state/voice. Reload the chat page to see the voice button.');
