// Start the Koji app when you log in: `node app/autostart.mjs on|off|status` (any OS, no admin).
// It runs `node app/up.mjs boot`, which starts the supervisor with a fresh build.
// - Windows: a value in HKCU\...\Run, launched through `conhost --headless` so no window pops up.
// - macOS: a LaunchAgent (~/Library/LaunchAgents/<label>.plist) with RunAtLoad.
// - Linux: an `@reboot` line in your crontab.
// The entry is named per instance (folder name), so Koji and a copy can each have one.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stopIfOtherAgent } from './own-home.mjs';

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
stopIfOtherAgent(APP, HOME);
const NAME = `Koji-${path.basename(HOME).replace(/[^\w.-]/g, '')}`;
const UP = path.join(APP, 'up.mjs');
const NODE = process.execPath;
const cmd = process.argv[2] ?? 'status';

const run = (file, args, input) => execFileSync(file, args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
const tryRun = (...a) => { try { return run(...a); } catch { return ''; } };

const win = {
  key: 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
  get: () => tryRun('reg', ['query', win.key, '/v', NAME]).match(/REG_SZ\s+(.*)/)?.[1].trim() ?? null,
  on: () => run('reg', ['add', win.key, '/v', NAME, '/t', 'REG_SZ', '/f', '/d',
    `conhost.exe --headless "${NODE}" "${UP}" boot`]),
  off: () => tryRun('reg', ['delete', win.key, '/v', NAME, '/f']),
};

const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', `com.koji.${NAME.toLowerCase()}.plist`);
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const mac = {
  get: () => (fs.existsSync(plist) ? plist : null),
  on: () => {
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.koji.${esc(NAME.toLowerCase())}</string>
  <key>ProgramArguments</key><array><string>${esc(NODE)}</string><string>${esc(UP)}</string><string>boot</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${esc(process.env.PATH ?? '')}</string></dict>
  <key>RunAtLoad</key><true/>
</dict></plist>
`);
  },
  off: () => fs.rmSync(plist, { force: true }),
};

const tag = `# ${NAME} autostart`;
const lines = () => tryRun('crontab', ['-l']).split('\n').filter((l) => l && !l.endsWith(tag));
const linux = {
  get: () => tryRun('crontab', ['-l']).split('\n').find((l) => l.endsWith(tag)) ?? null,
  on: () => run('crontab', ['-'], [...lines(),
    `@reboot PATH='${process.env.PATH}' '${NODE}' '${UP}' boot >/dev/null 2>&1 ${tag}`].join('\n') + '\n'),
  off: () => run('crontab', ['-'], lines().join('\n') + '\n'),
};

const os_ = { win32: win, darwin: mac }[process.platform] ?? linux;

if (cmd === 'on') {
  os_.on();
  console.log(`On: the Koji app (${HOME}) starts when you log in.\n  ${os_.get()}`);
} else if (cmd === 'off') {
  os_.off();
  console.log('Off: the Koji app no longer starts at login.');
} else if (cmd === 'status') {
  const v = os_.get();
  console.log(v ? `On: ${v}` : 'Off. Turn on with: node app/autostart.mjs on');
} else {
  console.error('Usage: node app/autostart.mjs on|off|status');
  process.exit(1);
}
