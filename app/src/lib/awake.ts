import { spawn, type ChildProcess } from 'node:child_process';
import { getControl } from './control';

// Keep the computer awake while Koji works (t3code #34128): a heartbeat or long job dies if the machine sleeps mid-run.
// One small helper process holds the "don't sleep" request; killing it lets go. The screen may still turn off.
// Released 60 s after the last run ends, so back-to-back runs don't flap. The helper also exits if this app dies,
// so a crash can't keep the machine up forever. Off switch: "keepAwake": false in state/control.json.
// - Windows: PowerShell calls SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) and waits on our pid.
// - macOS: caffeinate -i -w <pid>.
// - Linux: systemd-inhibit --what=idle:sleep around tail --pid=<pid> (skipped if systemd-inhibit is missing).

const RELEASE_MS = 60_000;
let child: ChildProcess | null = null;
let release: NodeJS.Timeout | null = null;

function spawnHold(): ChildProcess | null {
  const pid = process.pid;
  const opts = { stdio: 'ignore' as const, windowsHide: true };
  let p: ChildProcess;
  if (process.platform === 'win32') {
    const ps = `$p=${pid}
Add-Type -Namespace K -Name A -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
[K.A]::SetThreadExecutionState(0x80000001) | Out-Null
while (Get-Process -Id $p -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 20 }`;
    p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], opts);
  } else if (process.platform === 'darwin') {
    p = spawn('caffeinate', ['-i', '-w', String(pid)], opts);
  } else {
    p = spawn('systemd-inhibit', ['--what=idle:sleep', '--who=Koji', '--why=Koji is working', '--mode=block', 'tail', `--pid=${pid}`, '-f', '/dev/null'], opts);
  }
  p.on('error', () => { if (child === p) child = null; }); // tool missing: run without it
  p.on('exit', () => { if (child === p) child = null; });
  return p;
}

/** Call whenever the number of running jobs changes. */
export function holdAwake(busy: boolean) {
  if (busy && getControl().keepAwake !== false) {
    if (release) { clearTimeout(release); release = null; }
    if (!child) child = spawnHold();
  } else if (child && !release) {
    release = setTimeout(() => { release = null; child?.kill(); child = null; }, busy ? 0 : RELEASE_MS);
  }
}

/** For Status: 'held' while working, 'releasing' in the 60 s after, 'off' otherwise. */
export const awakeState = () => (child ? (release ? 'releasing' : 'held') : 'off');
