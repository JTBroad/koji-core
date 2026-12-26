// Koji's one command for the app: `node app/up.mjs ["reason"]` (from any folder, any OS).
// - Running: asks the supervisor (start.mjs) to rebuild and restart, then waits for the result.
// - Not running: starts it in the background with a fresh build (output: logs/app.log).
// Exit code 0 = the new build is up. Status: state/app.json.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { firstRun } from './first-run.mjs';
import { stopIfOtherAgent } from './own-home.mjs';

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
stopIfOtherAgent(APP, HOME);
const STATUS = path.join(HOME, 'state', 'app.json');
const FLAG = path.join(HOME, 'state', 'restart');
const reason = process.argv.slice(2).join(' ').trim() || 'requested';

const read = () => {
  try {
    return JSON.parse(fs.readFileSync(STATUS, 'utf8'));
  } catch {
    return {};
  }
};
// PORT, if set, wins and is remembered (state/app.json); otherwise the last one this instance used, else 4321.
const PORT = process.env.PORT || String(read().port ?? '4321');
const alive = (pid) => {
  try {
    return !!pid && (process.kill(pid, 0), true);
  } catch (e) {
    return e.code === 'EPERM';
  }
};
const healthy = () => fetch(`http://127.0.0.1:${PORT}/api/health`).then((r) => r.ok, () => false);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const asked = new Date().toISOString();
const s = read();
// Status from before this boot names dead pids, which the OS may have reused for something else.
const sinceBoot = (s.updated ?? '') > new Date(Date.now() - os.uptime() * 1000).toISOString();
if (sinceBoot && alive(s.supervisorPid)) {
  firstRun(HOME);
  fs.writeFileSync(FLAG, reason);
  console.log(`Asked the app to rebuild and restart (${reason}).`);
  if (process.env.KOJI_JOB) {
    // Inside an app job: the restart waits for this job, so waiting here would deadlock.
    console.log('Running inside an app job, so the restart happens when this job ends. The result goes to state/app.json.');
    process.exit(0);
  }
} else if (await healthy()) {
  // No status file: this copy never started, so whatever answers is someone else's (likely another agent).
  const next = Number(PORT) + 1;
  console.error(fs.existsSync(STATUS)
    ? 'The app is running without the supervisor (started before up.mjs existed).\nStop it once (Ctrl+C in its window), then run this again.'
    : `Port ${PORT} is taken, probably by another agent on this computer. Leave it running and give this one its own ports:\n  PORT=${next} TS_HTTPS_PORT=8443 node app/up.mjs\n  Windows PowerShell: $env:PORT=${next}; $env:TS_HTTPS_PORT=8443; node app/up.mjs\nBoth are remembered.`);
  process.exit(1);
} else {
  firstRun(HOME);
  fs.mkdirSync(path.join(HOME, 'logs'), { recursive: true });
  const log = fs.openSync(path.join(HOME, 'logs', 'app.log'), 'a');
  const child = spawn(process.execPath, [path.join(APP, 'start.mjs'), '--rebuild'], {
    cwd: APP,
    env: { ...process.env, KOJI_HOME: HOME, PORT },
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  child.unref();
  console.log(`Started the app in the background with a fresh build (pid ${child.pid}, log: logs/app.log).`);
}

// Wait for the outcome: up to 20 min, since a restart waits for Koji's current job to finish.
let last = '';
for (const end = Date.now() + 20 * 60_000; Date.now() < end; await sleep(2000)) {
  const st = read();
  if ((st.updated ?? '') < asked) continue;
  const line = `${st.state}${st.message ? ': ' + st.message : ''}`;
  if (line !== last) console.log(`  ${line}`);
  last = line;
  const built = st.build && st.build.at >= asked ? st.build : null;
  if (built && !built.ok) {
    console.log(`Build failed: ${built.message}\n${built.log ?? ''}\nFull output: logs/app-build.log`);
    process.exit(1);
  }
  if (built?.ok && st.state === 'running' && st.since >= asked) {
    console.log(`App is up at http://127.0.0.1:${PORT} (commit ${st.commit ?? '?'}).`);
    process.exit(0);
  }
  if (st.state === 'no-build' || st.state === 'crash-loop') process.exit(1);
}
console.error('Timed out waiting for the app. See state/app.json and logs/app.log.');
process.exit(1);
