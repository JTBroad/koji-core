// Tests for unsent text staying with its own thread (scripts/drafts.ts), with a pretend message box and storage.
// Run: node app/drafts-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const { outputFiles } = await build({ entryPoints: [path.join(here, 'src/scripts/drafts.ts')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const { mountDrafts } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));

const storage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
};
function page(store = storage(), at = 'new') {
  const box = { value: '' }, p = { at, box, store };
  const d = mountDrafts({ box: () => box, now: () => p.at, fit: () => {}, store });
  return Object.assign(p, { d, type: (t) => { box.value = t; d.save(); }, go: (to) => { p.at = to; d.show(); return box.value; } });
}

test('each thread keeps its own text, and a new page (reload) still has it', () => {
  const p = page();
  p.type('for a new chat');
  assert.equal(p.go('a'), '');
  p.type('for a\n');
  assert.equal(p.go('b'), '');
  assert.equal(p.go('a'), 'for a\n');
  assert.equal(p.go('new'), 'for a new chat');
  assert.equal(page(p.store).go('a'), 'for a\n');
});

test('an emptied box leaves nothing behind', () => {
  const p = page(undefined, 'a');
  p.type('x'); p.type(' ');
  assert.equal(p.store.length, 0);
});

test('a sent message leaves its own thread only, and text typed since stays', () => {
  const p = page(undefined, 'a');
  p.type('hello');
  p.go('b'); p.type('hello');
  p.d.sent('a', 'hello');
  assert.equal(p.box.value, 'hello');
  assert.equal(p.go('a'), '');
  p.type('one'); p.type('one two');
  p.d.sent('a', 'one');
  assert.equal(p.box.value, 'two');
});

test('something that got ready late goes to the thread it was meant for', () => {
  const p = page(undefined, 'a');
  p.type('see');
  p.go('b');
  assert.equal(p.d.add('a', 'file.png'), false);
  assert.equal(p.box.value, '');
  assert.equal(p.go('a'), 'see\n\nfile.png');
  assert.equal(p.d.add('a', 'more'), true);
});

test('a task that gets its chat takes its draft along', () => {
  const p = page(undefined, 'task:x');
  p.type('note');
  const at = p.at;
  p.d.settle((s) => (s === 'x' ? 'c1' : undefined), 'x');
  assert.equal(p.d.here(at), true); // still open under its old name
  p.type('note, longer');
  assert.equal(p.go('c1'), 'note, longer');
  p.d.settle((s) => (s === 'x' ? 'c1' : undefined), null);
  p.d.sent(at, 'note, longer');
  assert.equal(p.box.value, '');
  assert.equal(p.store.length, 0);
});

test('a button’s text replaces the last button’s text, never what was typed', () => {
  const p = page();
  p.d.place('Vote: A'); p.d.place('Vote: B');
  assert.equal(p.box.value, 'Vote: B');
  p.type('mine'); p.d.place('Vote: C');
  assert.equal(p.box.value, 'mine\n\nVote: C');
});

test('drafts of deleted chats go, the rest stay', () => {
  const p = page();
  for (const at of ['new', 'a', 'side:a', 'gone', 'side:gone', 'task:x']) p.d.set(at, 't');
  p.d.prune([]);
  assert.equal(p.store.length, 6);
  p.d.prune(['a']);
  assert.deepEqual(['new', 'a', 'side:a', 'gone', 'side:gone', 'task:x'].map((k) => p.d.get(k)), ['t', 't', 't', '', '', 't']);
});

test('blocked storage: drafts still work until the page closes', () => {
  const no = () => { throw new Error('blocked'); };
  const p = page({ getItem: no, setItem: no, removeItem: no, key: no, get length() { return no(); } }, 'a');
  p.type('x');
  assert.equal(p.go('b'), '');
  assert.equal(p.go('a'), 'x');
  p.type('');
  p.go('b');
  assert.equal(p.go('a'), '');
});
