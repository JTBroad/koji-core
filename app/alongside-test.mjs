// Test side-by-side runs (chats.ts wantsAlongside, createAlongside, foldPrompt, withHandoff; queue.ts enqueue).
// Run: node app/alongside-test.mjs. Points KOJI_HOME at a throwaway instance, so the real chats are never touched.
// The engine parts (landing, one fold-in for two answers, Undo) are checked live in the app, not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alongside-test-'));
process.env.KOJI_HOME = tmp;
const out = path.join(tmp, 'bundle.mjs');
await build({
  stdin: { contents: "export * from './src/lib/chats'; export * from './src/lib/queue';", resolveDir: here, loader: 'ts' },
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const { createChat, getChat, appendMessage, markSeen, markLanded, setChatProject, wantsAlongside, createAlongside, foldPrompt, withHandoff, readMessages, enqueue, listQueue } = await import(pathToFileURL(out).href);

const say = (id, role, text, extra = {}) => appendMessage(id, { time: new Date().toISOString(), role, text, ...(role === 'assistant' ? { harness: 'claude', costUsd: 0.25 } : {}), ...extra });

test('wantsAlongside reads the trigger words and respects a "no"', () => {
  for (const t of ['run this now', 'do it side by side', 'side-by-side: what day is it', 'alongside', 'ask it in parallel please', 'run now: 2+2', 'side by side tell me the weather for tomorrow', 'check the weather, in parallel', 'ok side by side: 2+2']) assert.equal(wantsAlongside(t), true, t);
  for (const t of ["don't run it now", 'not side by side', 'do not run this now', 'run it next', 'hi', 'what is the weather', 'it doesnt seem the side by side chats are working', 'put the button alongside the input', 'can we run them in parallel later?']) assert.equal(wantsAlongside(t), false, t);
});

test('createAlongside forks the main chat and links back to it', () => {
  const main = createChat('claude', 'claude-opus-5-5', 'medium');
  setChatProject([main.id], 'koji-app');
  say(main.id, 'user', 'start');
  say(main.id, 'assistant', 'started');
  markSeen(main.id, 'claude');
  const side = createAlongside(getChat(main.id), 'what is 2+2 and also explain it at some length');
  assert.equal(side.alongsideOf, main.id);
  assert.equal(side.forkOf, main.id);
  assert.equal(side.project, 'koji-app');
  assert.match(side.title, /^Alongside: what is 2\+2/);
  assert.equal(side.landed, undefined);
  const msgs = readMessages(side.id);
  assert.equal(msgs[0].text, 'start');
  assert.match(msgs.at(-1).text, /Running alongside/);
  markLanded(side.id);
  assert.equal(getChat(side.id).landed, true);
});

test('foldPrompt bundles landed answers once, and the handoff never repeats them', () => {
  const main = createChat('claude', 'claude-opus-5-5', 'medium');
  say(main.id, 'user', 'start');
  say(main.id, 'assistant', 'started');
  markSeen(main.id, 'claude');
  assert.equal(foldPrompt(main.id), null, 'nothing landed yet');

  say(main.id, 'assistant', 'ANSWER-ONE-TEXT', { alongside: 'side-1', asked: 'first question' });
  say(main.id, 'assistant', 'ANSWER-TWO-TEXT', { alongside: 'side-2', asked: 'second question' });
  const f = foldPrompt(main.id);
  assert.match(f.label, /2 side-by-side answers/);
  assert.match(f.prompt, /first question/);
  assert.match(f.prompt, /ANSWER-ONE-TEXT/);
  assert.match(f.prompt, /ANSWER-TWO-TEXT/);

  // The model check's bug (work/tla/explore.mjs): a fold-in that fails must not count as delivered
  say(main.id, 'user', f.label, { fold: true });
  say(main.id, 'error', 'The Claude Code run failed.');
  const again = foldPrompt(main.id, true);
  assert.match(again.prompt, /ANSWER-ONE-TEXT/, 'still owed after a failed turn');
  assert.match(again.prompt, /then answer the user's message/, 'carry wording for a normal turn');

  // A successful reply records how far it delivered; an answer landing mid-turn stays owed
  const upTo = foldPrompt(main.id).upTo;
  say(main.id, 'user', f.label, { fold: true });
  say(main.id, 'assistant', 'LATE-ANSWER-TEXT', { alongside: 'side-late', asked: 'late' });
  say(main.id, 'assistant', 'FOLD-REPLY-TEXT', { foldedUpTo: upTo });
  const late = foldPrompt(main.id);
  assert.match(late.prompt, /LATE-ANSWER-TEXT/);
  assert.doesNotMatch(late.prompt, /ANSWER-ONE-TEXT/, 'delivered ones are not sent twice');
  say(main.id, 'assistant', 'CARRY-REPLY', { foldedUpTo: late.upTo });
  assert.equal(foldPrompt(main.id), null, 'all delivered');

  say(main.id, 'assistant', 'ANSWER-THREE-TEXT', { alongside: 'side-3', asked: 'third' });
  assert.match(foldPrompt(main.id).label, /1 side-by-side answer$/, 'a later answer starts the next fold-in');

  // Another harness catching up sees the normal talk, not the landed answers or the fold-in line
  const handoff = withHandoff(getChat(main.id), 'copilot', 'next', false).prompt;
  assert.match(handoff, /started/);
  assert.match(handoff, /FOLD-REPLY-TEXT/);
  assert.doesNotMatch(handoff, /ANSWER-ONE-TEXT|ANSWER-TWO-TEXT|ANSWER-THREE-TEXT|LATE-ANSWER-TEXT/);
  assert.doesNotMatch(handoff, /Folding in/);
  // And the same chat resumed by its own harness gets nothing extra
  assert.equal(withHandoff(getChat(main.id), 'claude', 'next', true).prompt, 'next');
});

test('a fold-in is stored on the queue entry', () => {
  const q = enqueue('some-chat', '(fold-in)', undefined, true);
  assert.equal(q.fold, true);
  assert.equal(listQueue().find((x) => x.id === q.id).fold, true);
  const plain = enqueue('some-chat', 'hello');
  assert.equal(plain.fold, undefined);
});
