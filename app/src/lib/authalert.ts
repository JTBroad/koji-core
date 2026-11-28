import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from './paths';
import { notify } from './push';
import type { Run } from './runs';

// A login that stops working fails every run quietly, so tell the phone: one push per outage, not one per failed run.
// state/auth-alert.json holds, per harness, when that push went out; the next successful run there clears it.
// This only detects and notifies. It never touches the login. Off switch: remove the watchLogin call in lib/engine.ts
// (or turn notifications off on the phone).
//
// Per harness: Claude Code only. Copilot CLI, pi and Codex are not supported yet: we haven't seen what their login
// failure looks like. To add one, give it a row below with its real error text and the command that fixes it.
const LOGIN_FAILURES: Record<string, { match: RegExp; label: string; fix: string }> = {
  // Matched at the start only, so a run that merely mentions these words doesn't count.
  claude: { match: /^\s*(?:\w*error:\s*)?(?:failed to authenticate|not logged in\b)/i, label: 'Claude', fix: 'claude auth login' },
};

const FILE = path.join(STATE_DIR, 'auth-alert.json');
const load = () => readJson<Record<string, string>>(FILE, {});
const clear = (harness: string) => {
  const { [harness]: was, ...rest } = load();
  if (was) writeJson(FILE, rest);
};

/**
 * Call once for every finished run. `errorText` is what the harness said when it failed. In quiet hours nothing is sent
 * or marked: the first failure after they end sends it.
 */
export async function watchLogin(harness: string, result: Run['result'], errorText: string, quiet: boolean, send: typeof notify = notify) {
  if (result === 'success') return clear(harness);
  const known = LOGIN_FAILURES[harness];
  if (result !== 'error' || !known || !known.match.test(errorText) || quiet || load()[harness]) return;
  writeJson(FILE, { ...load(), [harness]: new Date().toISOString() }); // mark first: runs that fail side by side send one push
  const sent = await send(`${known.label} login stopped working`, `Chats and background runs are failing. On the computer, run: ${known.fix}`, '/').catch(() => 0);
  if (!sent) clear(harness); // it reached no device, so the next failed run tries again
}
