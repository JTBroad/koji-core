// Stops a script when KOJI_HOME points at a different agent. Chats, beats and the web terminal pass KOJI_HOME (and the
// ports) on, so a new copy's script run from one of them would act on the first agent. It never switches by itself.
// Node built-ins only: up.mjs and start.mjs run before the packages are installed.
import fs from 'node:fs';
import path from 'node:path';

// The file itself, not its spelled path: drive letter case and links don't matter.
const id = (f) => {
  const s = fs.statSync(f, { bigint: true });
  return `${s.dev}:${s.ino}`;
};

/** `app` is the calling script's folder. A KOJI_HOME with no app/up.mjs (a data or test folder) is fine. */
export function stopIfOtherAgent(app, home) {
  const theirs = path.join(home, 'app', 'up.mjs');
  if (!fs.existsSync(theirs) || id(theirs) === id(path.join(app, 'up.mjs'))) return;
  const script = path.basename(process.argv[1]);
  console.error(`Stopped, nothing changed: KOJI_HOME points at another agent.
  KOJI_HOME:    ${home}
  this script:  ${path.join(app, script)}
Koji passes its own settings on to its chats, beats and web terminal.
To run this folder's agent, use a plain terminal, or clear those settings first:
  sh:          unset KOJI_HOME PORT TERM_PORT TS_HTTPS_PORT
  PowerShell:  Remove-Item Env:KOJI_HOME,Env:PORT,Env:TERM_PORT,Env:TS_HTTPS_PORT -ErrorAction Ignore
To act on the other agent, run its own script:  node "${path.join(home, 'app', script)}"`);
  process.exit(1);
}
