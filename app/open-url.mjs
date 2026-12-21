// Set as BROWSER for runs the app starts: a command that wants to open a page gets its URL posted to the chat instead
// of a browser popping up on the desktop. Usage: node app/open-url.mjs <url>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = path.dirname(fileURLToPath(import.meta.url));
const MAX_URL_LENGTH = 2000;

/** Accept only http:// or https:// URLs up to 2,000 characters. */
export function checkUrl(raw) {
  if (typeof raw !== 'string') return { error: 'Missing URL.' };
  const s = raw.trim();
  if (!s) return { error: 'Empty URL.' };
  if (s.length > MAX_URL_LENGTH) return { error: `URL too long (${s.length} > ${MAX_URL_LENGTH}).` };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { error: 'Invalid URL.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: `Refused protocol: ${parsed.protocol}` };
  }
  return { url: parsed.href };
}

/**
 * The BROWSER value for chat runs. Node runs this script directly: no .cmd or shell in between, because cmd.exe
 * ends a command at `&` and would cut a login URL in half. Paths are quoted and use forward slashes, so tools that
 * split BROWSER like a shell (gh, Python's webbrowser) keep the program and the script together.
 */
export function browserCommand(nodePath, scriptPath) {
  const q = (p) => `"${p.replace(/\\/g, '/')}"`;
  return `${q(nodePath)} ${q(scriptPath)}`;
}

/** Append one note line directly to the chat archive without touching state/chats.json. */
function postToChat(home, chatId, url) {
  const indexPath = path.join(home, 'state', 'chats.json');
  let chats;
  try {
    chats = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  } catch {
    return;
  }
  const meta = Array.isArray(chats) ? chats.find((c) => c?.id === chatId) : null;
  if (!meta?.created || typeof meta.created !== 'string') return;
  const archiveFile = path.join(home, 'archive', 'chats', meta.created.slice(0, 7), `${chatId}.jsonl`);
  fs.mkdirSync(path.dirname(archiveFile), { recursive: true });
  const msg = {
    time: new Date().toISOString(),
    role: 'note',
    text: `A command wants to open a page: ${url}`,
    link: url,
  };
  fs.appendFileSync(archiveFile, JSON.stringify(msg) + '\n');
}

function main() {
  const res = checkUrl(process.argv[2]);
  if ('error' in res) {
    console.log(`open-url: ignored (${res.error})`);
    return;
  }
  const { url } = res;
  console.log(`open-url: ${url}`);
  const chatId = process.env.KOJI_CHAT;
  if (!chatId) return;
  const home = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
  try {
    postToChat(home, chatId, url);
  } catch (err) {
    console.log(`open-url: could not post to chat (${err?.message ?? err})`);
  }
}

// Always exit 0 so calling CLI tools don't fail.
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try { main(); } catch {}
  process.exit(0);
}
