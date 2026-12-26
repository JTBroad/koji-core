// The agent's way to open a new chat from a chat run: `node "$KOJI_HOME/app/new-chat.mjs" [--folder <path>]` (or `[--here --folder <path>]`).
// It starts in the same harness, model and effort as the chat it runs in (KOJI_CHAT), and prints the new chat's URL.
// The page shows a toast and jumps to it. `--here --folder <path>` moves the chat you're in instead: its next
// message starts a fresh session in that folder, with the chat so far as a handoff.
// `--attach <path>` / `--detach <path>` add or remove an extra folder on the chat you're in: it stays in its folder,
// and from the next message it can also read and edit that one (the page lists it under "Also attached").
// `--project <name> [--carry "<text>"]` sends the user to that project's main thread (made if missing); `--carry` alone
// opens a new loose chat. The page jumps there with the text waiting in the composer. Ask the user before doing this.
// `--fresh` starts a new segment for the chat you're in: from the next message, a fresh session (a main thread reads its brief).
// `--needs "<question>" [--choices "A | B | C"] [--pick "A"]`: you can't go on in this chat without the user. It goes under
// Needs you in the chat list, and their next message clears it. `--needs-off` takes it back. Not for a finished reply.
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
const attachAt = args.findIndex((a) => a === '--attach' || a === '--detach');
if (attachAt >= 0 && !args[attachAt + 1]) {
  console.error(`${args[attachAt]} needs a path.`);
  process.exit(1);
}
const here = args.includes('--here');
const fresh = args.includes('--fresh');
const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? '' : null; };
const project = val('--project'), carry = val('--carry'), needs = val('--needs');
if (project === '' || (project && !fs.existsSync(path.join(HOME, 'projects', project, 'project.md')))) {
  console.error(`No project "${project}". Names are the folders in projects/.`);
  process.exit(1);
}
if (here && at < 0) {
  console.error('--here needs --folder <path>: where to move this chat.');
  process.exit(1);
}

// Bundle the chat code into a temp folder (same as the tests), so this script can use chats.ts directly.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'koji-new-chat-'));
try {
  const out = path.join(tmp, 'chats.mjs');
  await build({
    stdin: { contents: "export * from './src/lib/chats'; export { flagChat, unflagChat } from './src/lib/marks';", resolveDir: APP, loader: 'ts' },
    bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  const { getChat, createChat, moveChat, checkFolder, setChatDir, freshStart, sendUserTo, flagChat, unflagChat } = await import(pathToFileURL(out).href);

  const source = getChat(from);
  if (!source) {
    console.error(`No chat ${from} to start from.`);
    process.exit(1);
  }
  if (needs !== null) {
    const f = flagChat(from, { question: needs, choices: val('--choices') ?? '', pick: val('--pick') ?? '' });
    if ('error' in f) {
      console.error(f.error);
      process.exit(1);
    }
    console.log(`Flagged: this chat shows under Needs you when the reply ends (inbox/${f.slug}.md; the app commits it). Ask it in your reply too. Their next message here clears it.`);
    process.exit(0);
  }
  if (args.includes('--needs-off')) {
    console.log(unflagChat(from) ? 'Taken back: this chat no longer waits on the user.' : 'This chat had no open question.');
    process.exit(0);
  }
  if (attachAt >= 0) {
    const attach = args[attachAt] === '--attach';
    let dir = args[attachAt + 1];
    if (attach) {
      const f = checkFolder(dir);
      if ('error' in f) {
        console.error(f.error);
        process.exit(1);
      }
      dir = f.folder;
    }
    const chat = setChatDir(from, path.resolve(dir), attach);
    console.log(`${attach ? 'Attached' : 'Detached'} ${dir}. Attached now: ${chat.dirs?.join(', ') || 'none'}. Takes effect on the next message.`);
    process.exit(0);
  }
  if (fresh) {
    freshStart(from, 'New segment: the topic changed, so the next message starts a fresh session (a main thread reads its brief). Everything above stays here.', true);
    console.log('Done. This reply finishes in the current session; the next message starts a new segment.');
    process.exit(0);
  }
  if (project !== null || carry !== null) {
    const chat = sendUserTo(source, project, carry ?? '');
    console.log(`Sent the user to ${project ? `the ${project} main thread` : 'a new chat'}${carry ? ' with the text in its composer' : ''}: /chat?id=${chat.id}`);
    process.exit(0);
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
