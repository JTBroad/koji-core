// Exhaustive check of task threads: one inbox item, its thread, and everything that can run on it (a thread turn, a beat,
// a scan) or change it (reply, pick, Stop, Later, Done), in every order. Code it mirrors: app/src/lib/task-threads.ts,
// engine.run/finish, scan.scanCandidates, heartbeat.readyItems.
// Run: node app/models/task-model.mjs [--before]. Exits 1 if a rule breaks. Pure model: keep it in step with the code it names.

const FIXED = !process.argv.includes('--before'); // --before: the same app without the seven traps' fixes, to see the bug paths
const MAX_MSGS = 3;
const init = {
  next: 1,
  queue: [],          // { id, pick, nb } waiting messages; id 0 = "continue"; nb = waits for a limit reset
  active: null,       // { kind: 'turn' | 'beat' | 'scan', has: [ids], pick, id }
  who: 'user', status: 'open',
  last: 'koji',       // who wrote the last update that means something (Later and wake lines are skipped)
  seen: true,         // state/inbox-scan.json holds this version of the file
  left: false,        // the last look changed nothing, and the file is still that version (Run.left / a beat's start > mtime)
  owed: [],           // answers in the file no successful run has taken yet
  ok: {},             // answer -> successful runs that took it
  limited: false,     // the last turn stopped on a usage limit
  overlap: false,     // two runs were on the task at once
};

const touch = (x) => { x.seen = false; x.left = false; };
const scannable = (x) => x.status === 'open' && !x.seen && (x.last === 'user' || x.who === 'koji');
const beatable = (x) => x.status === 'open' && x.who === 'koji' && !x.left;
const guard = (x) => FIXED && x.queue.length > 0; // a message waits in this thread: background work stays off
const busy = (x) => (FIXED ? !!x.active : x.active?.kind === 'turn'); // before: a reply could start beside a beat or scan on the same task
const start = (x, a) => { if (x.active) x.overlap = true; x.active = a; };
const take = (x, ids) => { for (const id of ids) x.ok[id] = (x.ok[id] ?? 0) + 1; x.owed = x.owed.filter((i) => !ids.includes(i)); };

// task-threads.recordAnswer, then the turn
const turn = (x, { id, pick }) => {
  if (id || x.last !== 'user') { x.last = 'user'; touch(x); } // a bare "continue" isn't written over a waiting answer
  if (id) x.owed = [...x.owed, id];
  x.status = 'open';
  if (pick) { x.who = 'koji'; touch(x); }
  x.limited = false;
  start(x, { kind: 'turn', has: [...x.owed], pick, id });
};
const drain = (x) => {
  if (busy(x) || !x.queue.length || x.queue[0].nb) return;
  const [q, ...rest] = x.queue; x.queue = rest; turn(x, q);
};

const say = (pick) => (x) => {
  if (x.next > MAX_MSGS) return false;
  const m = { id: x.next++, pick, nb: false };
  if (busy(x) || x.queue.length) { x.queue = [...x.queue, m]; drain(x); } else turn(x, m);
  return true;
};

const actions = {
  reply: [[], say(false)],
  pick: [[], say(true)],
  // the model finished: it left the file alone, or wrote an update and set who acts next (or done)
  turnOk: [['same'], ['user'], ['koji'], ['done'], (x, how) => {
    if (x.active?.kind !== 'turn') return false;
    const a = x.active; x.active = null;
    take(x, a.has);
    if (how !== 'same' && x.status === 'open') { x.last = 'koji'; touch(x); if (how === 'done') x.status = 'done'; else x.who = how; }
    if (FIXED && x.status === 'open' ) { // landTurn: its own line if none was left, then "seen"
      x.last = 'koji'; x.seen = true;
      if (how === 'same') x.left = !a.pick;
    }
    drain(x); return true;
  }],
  // error, time limit, or usage limit; the model may have written an update before it died
  turnFail: [['same', false], ['same', true], ['wrote', false], (x, how, limited) => {
    if (x.active?.kind !== 'turn') return false;
    x.active = null; x.limited = limited;
    if (how === 'wrote' && x.status === 'open') { x.last = 'koji'; touch(x); }
    if (FIXED && x.owed.length && x.status !== 'done') { x.last = 'user'; touch(x); } // the answer goes back on the file, and the file counts as unseen
    drain(x); return true;
  }],
  // Stop: the user doesn't want it done. A pick goes back to the user.
  stop: [[], (x) => {
    if (x.active?.kind !== 'turn') return false;
    const a = x.active; x.active = null;
    x.owed = [];
    if (FIXED && x.status === 'open') { x.last = 'koji'; x.seen = true; x.left = true; if (a.pick && !x.queue.length) x.who = 'user'; }
    drain(x); return true;
  }],
  resume: [[], (x) => { if (!x.limited || x.active || x.queue.length) return false; x.queue = [{ id: 0, pick: false, nb: true }]; return true; }],
  reset: [[], (x) => { if (!x.queue[0]?.nb) return false; x.queue = x.queue.map((q) => ({ ...q, nb: false })); drain(x); return true; }],
  unqueue: [[], (x) => { if (!x.queue.length) return false; x.queue = x.queue.slice(1); drain(x); return true; }],
  // background work: never beside another run (blockedFor), never on a task with a message waiting (guard)
  beat: [[], (x) => { if (x.active || !beatable(x) || guard(x)) return false; start(x, { kind: 'beat', has: [...x.owed] }); return true; }],
  scan: [[], (x) => { if (x.active || !scannable(x) || guard(x)) return false; start(x, { kind: 'scan', has: [...x.owed] }); return true; }],
  bgOk: [['same'], ['user'], ['koji'], ['done'], (x, how) => {
    if (!x.active || x.active.kind === 'turn') return false;
    const a = x.active; x.active = null;
    if (how !== 'same' && x.status === 'open') { take(x, a.has); x.last = 'koji'; touch(x); if (how === 'done') x.status = 'done'; else x.who = how; }
    if (a.kind === 'scan' && !a.dirty) { x.seen = true; if (how === 'same') take(x, a.has); } // the scan looked and left it: its own rule 10
    if (a.kind === 'beat' && how === 'same') x.left = true;
    drain(x); return true;
  }],
  bgFail: [[], (x) => { if (!x.active || x.active.kind === 'turn') return false; x.active = null; drain(x); return true; }],
  // The user's buttons, any time
  later: [[], (x) => { if (x.status !== 'open') return false; x.status = 'later'; touch(x); if (x.active) x.active.dirty = true; if (!FIXED) x.last = 'user'; return true; }],
  wake: [[], (x) => { if (x.status !== 'later') return false; x.status = 'open'; touch(x); if (!FIXED) x.last = 'koji'; return true; }],
  done: [[], (x) => { if (x.status === 'done') return false; x.status = 'done'; x.owed = []; touch(x); if (x.active) x.active.dirty = true; return true; }],
  // Restore: back with the user, and marked seen so nothing starts by itself
  reopen: [[], (x) => { if (x.status !== 'done') return false; x.status = 'open'; x.who = 'user'; x.last = 'koji'; x.seen = true; x.left = false; return true; }],
};

const rules = {
  neverTwoRuns: (x) => !x.overlap,
  // An answer is taken by one successful run at most
  neverTwice: (x) => Object.values(x.ok).every((n) => n <= 1),
  // An answer nobody took yet is running, waiting, parked, or something will pick it up
  neverLost: (x) => !x.owed.length || !!x.active || x.queue.length > 0 || x.status === 'later' || scannable(x) || beatable(x),
  // After a turn that only answered a question, nothing starts on its own
  quietAfterAnswer: (x) => !(x.left && x.seen) || (!scannable(x) && !beatable(x)),
  // Queued messages never sit behind a free thread
  noStuck: (x) => x.active || !x.queue.length || x.queue[0].nb,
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
      if (fn(y, ...args) === false) continue;
      const k = key(y);
      if (seen.has(k)) continue;
      seen.set(k, { from: key(x), step: `${name}(${args.join(', ')})` });
      let bad = false;
      for (const [r, ok] of Object.entries(rules)) if (!ok(y)) { broken[r] ??= k; bad = true; }
      if (!bad) todo.push(y);
    }
  }
}
const pathTo = (k) => { const out = []; for (let s = seen.get(k); s; s = seen.get(s.from)) out.unshift(s.step); return out; };
console.log(`${seen.size} states, ${Object.keys(broken).length} broken rule(s)${FIXED ? '' : ' (before the fixes)'}`);
for (const [r, k] of Object.entries(broken)) console.log(`\n${r}\n  ${pathTo(k).join(' → ')}\n  ${k}`);
process.exit(Object.keys(broken).length ? 1 : 0);
