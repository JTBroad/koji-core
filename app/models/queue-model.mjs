// Exhaustive check of the chat queue: app/src/lib/queue.ts, engine.drainQueue/blockedFor, and the
// send / resume / unqueue / stop paths in app/src/pages/api/chats/index.ts. Two chats, maxChats = 1, 3 messages.
// Run: node app/models/queue-model.mjs [--before]. Exits 1 if a rule breaks. Pure model: keep it in step with the code it names.

const FIXED = !process.argv.includes('--before'); // --before: the code before the 2026-12-20 fixes, to see the bug paths. Fixes: unqueue drains, errors keep the text, Send now goes first
const MAX_CHATS = 1, MAX_MSGS = 3, CHATS = ['A', 'B'];
const init = {
  active: [],            // chats replying
  queue: [],             // { c, id, nb } oldest first; nb = notBefore still in the future
  next: 1,               // next message id
  started: { A: [], B: [] }, // ids each chat started, in order (a "continue" from resume has id 0)
  off: { A: false, B: false }, // run() would refuse this chat (harness off, folder gone, monthly cap)
  lost: 0,               // queued messages dropped with only an error line (their text is gone)
  promised: null,        // Send now: this chat's next message should be the next thing to start
  broke: false,          // a Send now promise was broken
  resumed: { A: false, B: false },
};

const blocked = (x, c) => x.active.includes(c) || x.active.length >= MAX_CHATS;
// engine.run for a chat: fails with an error if the chat is "off"; else the reply starts.
const run = (x, c, id) => {
  if (x.off[c]) { if (x.promised === c) x.promised = null; return 'err'; } // it can't run at all: the promise is moot
  if (x.promised && x.promised !== c) x.broke = true;
  if (x.promised === c) x.promised = null;
  x.active = [...x.active, c];
  x.started[c] = [...x.started[c], id];
  return null;
};
// engine.drainQueue, line by line
const drain = (x) => {
  const started = new Set();
  const order = FIXED && x.promised ? [...x.queue.filter((q) => q.c === x.promised), ...x.queue.filter((q) => q.c !== x.promised)] : [...x.queue];
  for (const q of order) {
    if (q.nb) { started.add(q.c); continue; }
    if (started.has(q.c) || blocked(x, q.c)) continue;
    x.queue = x.queue.filter((y) => y !== q);
    if (run(x, q.c, q.id) && q.id && !FIXED) x.lost++; // a typed message, not the timed "continue"
    started.add(q.c);
  }
};

const actions = {
  // POST send -> sendOrQueue
  send: [['A'], ['B'], (x, c) => {
    if (x.next > MAX_MSGS) return false;
    const id = x.next++;
    if (blocked(x, c) || x.queue.some((q) => q.c === c)) { x.queue = [...x.queue, { c, id, nb: false }]; drain(x); return true; }
    run(x, c, id); // an error here is a 409 and the page keeps the text: not lost
    return true;
  }],
  // a reply ends (finish -> setImmediate drain)
  finish: [['A'], ['B'], (x, c) => { if (!x.active.includes(c)) return false; x.active = x.active.filter((y) => y !== c); drain(x); return true; }],
  // "Send now" on this chat's first queued row: Stop the reply, and the toast says the next message starts now
  sendNow: [['A'], ['B'], (x, c) => {
    if (!x.active.includes(c) || !x.queue.some((q) => q.c === c)) return false;
    x.promised = c;
    x.active = x.active.filter((y) => y !== c); drain(x); return true;
  }],
  // Remove / Edit on a queued row
  unqueue: [[0], [1], [2], (x, i) => { if (i >= x.queue.length) return false; x.queue = x.queue.filter((_, j) => j !== i); if (FIXED) drain(x); return true; }],
  // Resume at reset: one timed "continue", refused if the chat has anything queued (index.ts 'resume')
  resume: [['A'], ['B'], (x, c) => {
    if (x.resumed[c] || x.active.includes(c) || x.queue.some((q) => q.c === c)) return false;
    x.resumed[c] = true; x.queue = [...x.queue, { c, id: 0, nb: true }]; return true;
  }],
  // the reset time passes; the next tick drains
  resetPasses: [[], (x) => { if (!x.queue.some((q) => q.nb)) return false; x.queue = x.queue.map((q) => ({ ...q, nb: false })); drain(x); return true; }],
  // a harness gets turned off, a folder goes missing, or the monthly cap is hit
  turnOff: [['A'], ['B'], (x, c) => { if (x.off[c]) return false; x.off[c] = true; return true; }],
  tick: [[], (x) => { const before = JSON.stringify(x); drain(x); return JSON.stringify(x) !== before; }],
};

const rules = {
  // Within a chat, messages start in the order they were sent ("continue" excluded)
  fifoPerChat: (x) => CHATS.every((c) => x.started[c].filter(Boolean).every((id, i, a) => i === 0 || a[i - 1] < id)),
  // After any step, nothing runnable sits in the queue while there's room for it
  noStuck: (x) => !x.queue.some((q, i) => !q.nb && !x.off[q.c] && !blocked(x, q.c) && !x.queue.slice(0, i).some((p) => p.c === q.c)),
  // A queued message never vanishes with only an error line
  noSilentLoss: (x) => x.lost === 0,
  // Send now: the stopped chat's message is the next thing that starts
  sendNowKept: (x) => !x.broke,
};

const key = (x) => JSON.stringify(x);
const seen = new Map([[key(init), null]]);
const todo = [init];
const broken = {};
while (todo.length) {
  const x = todo.shift();
  for (const [name, spec] of Object.entries(actions)) {
    const fn = spec.at(-1);
    for (const args of spec.length > 1 ? spec.slice(0, -1) : [[]]) {
      const y = structuredClone(x);
      if (!fn(y, ...args)) continue;
      const k = key(y);
      if (seen.has(k)) continue;
      seen.set(k, { from: key(x), step: `${name}(${args.join(', ')})` });
      todo.push(y);
      for (const [r, ok] of Object.entries(rules)) if (!broken[r] && !ok(y)) broken[r] = k;
    }
  }
}
console.log(`${seen.size} distinct states, search complete.`);
for (const r of Object.keys(rules)) {
  if (!broken[r]) { console.log(`PASS ${r}`); continue; }
  const path = [];
  for (let k = broken[r]; seen.get(k); k = seen.get(k).from) {
    const s = JSON.parse(k);
    path.unshift(`${seen.get(k).step.padEnd(16)} active=[${s.active}] queue=[${s.queue.map((q) => `${q.c}${q.id}${q.nb ? '⏲' : ''}`)}] off=${CHATS.filter((c) => s.off[c])}`);
  }
  console.log(`FAIL ${r}:\n  ${path.map((p, i) => `${i + 1}. ${p}`).join('\n  ')}`);
}

if (Object.keys(broken).length) process.exit(1);
