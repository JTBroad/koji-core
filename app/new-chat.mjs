// The agent's way to open a new chat from a chat run: `node "$KOJI_HOME/app/new-chat.mjs" [--folder <path>]` (or `[--here --folder <path>]`).
// It starts in the same harness, model and effort as the chat it runs in (KOJI_CHAT), and prints the new chat's URL.
// The page shows a toast and jumps to it. `--here --folder <path>` moves the chat you're in instead: its next
// message starts a fresh session in that folder, with the chat so far as a handoff.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const APP = path.dirname(fileURLToPath(import.meta.url));
const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(APP, '..'));
process.env.KOJI_HOME = HOME; // paths.ts reads it when the bundle loads

const args = process.argv.slice(2);
const at = args.indexOf('--folder');
const from = process.env.KOJI_CHAT;
if (!from) {
  console.error('Not in a chat: KOJI_CHAT is not set. Run this from a chat run.');
  process.exit(1);
}
if (at >= 0 && !args[at + 1]) {
  console.error('--folder needs a path.');
  process.exit(1);
}
const here = args.includes('--here');
if (here && at < 0) {
  console.error('--here needs --folder <path>: where to move this chat.');
  process.exit(1);
}

// Bundle the chat code into a temp folder (same as the tests), so this script can use chats.ts directly.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-new-chat-'));
try {
  const out = path.join(tmp, 'chats.mjs');
  await build({
    stdin: { contents: "export * from './src/lib/chats';", resolveDir: APP, loader: 'ts' },
    bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  const { getChat, createChat, moveChat, checkFolder } = await import(pathToFileURL(out).href);

  const source = getChat(from);
  if (!source) {
    console.error(`No chat ${from} to start from.`);
    process.exit(1);
  }
  let folder;
  if (at >= 0) {
    const f = checkFolder(args[at + 1]);
    if ('error' in f) {
      console.error(f.error);
      process.exit(1);
    }
    folder = f.folder;
  }
  if (here) {
    moveChat(from, folder, true); // true: this run is still going, so its end must not mark the new session as seen
    console.log(`Moved this chat to ${folder}. It keeps working here until this reply ends; the next message starts a fresh session there.`);
  } else {
  const chat = createChat(source.harness, source.model, source.effort, folder, from);
  console.log(`Opened a new chat${folder ? ` in ${folder}` : ''} (${source.harness}, ${source.model}): /chat?id=${chat.id}`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
