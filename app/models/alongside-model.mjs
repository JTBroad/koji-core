// Exhaustive breadth-first check of alongside.tla.ts (same actions, same rules), because tla-ts 0.0.24
// can crash with TlaStackLimitError even on its own counter example.
// Run: node app/models/alongside-model.mjs [--before]. Exits 1 if a rule breaks. Pure model: keep it in step with the code it names.

const init = { mainBusy: false, turnIsFold: false, turnTakes: 0, queue: [], s: ['idle', 'idle'], landed: 0, foldLine: 0, modelSaw: 0, l: [0, 0], lastOk: true };
// FIXED = true models the fix: every main turn carries owed answers; only a successful reply marks them given.
const FIXED = !process.argv.includes('--before'); // --before: the code before the 2026-12-20 fixes, to see the bug paths

const drain = (x) => {
  if (x.mainBusy || x.queue.length === 0) return;
  const head = x.queue[0];
  x.queue = x.queue.slice(1);
  if (head === 1) {
    if (FIXED ? x.landed === x.modelSaw : x.landed === x.foldLine) return; // NOTHING_TO_FOLD
    x.turnTakes = x.landed; x.foldLine = x.landed; x.turnIsFold = true;
  } else { x.turnIsFold = false; if (FIXED) x.turnTakes = x.landed; }
  x.mainBusy = true;
};
const startSide = (x) => {
  if (x.s[0] === 'idle') x.s[0] = 'running';
  else if (x.s[1] === 'idle') x.s[1] = 'running';
  else x.queue = [...x.queue, 0];
};

const actions = {
  userSend: [[true], [false], (x, trigger) => {
    if (x.queue.length >= 2) return false;
    if (x.mainBusy && trigger) { startSide(x); return true; }
    if (!x.mainBusy && x.queue.length === 0) { x.turnIsFold = false; if (FIXED) x.turnTakes = x.landed; x.mainBusy = true; return true; }
    x.queue = [...x.queue, 0]; drain(x); return true;
  }],
  runAlongsideButton: [[0], [1], (x, i) => {
    if (i >= x.queue.length || x.queue[i] !== 0) return false;
    if (x.s[0] !== 'idle' && x.s[1] !== 'idle') return false;
    x.queue = x.queue.filter((_, j) => j !== i); startSide(x); return true;
  }],
  sideFinish: [[0, true], [0, false], [1, true], [1, false], (x, s, ok) => {
    if (x.s[s] !== 'running') return false;
    x.s[s] = 'landed'; x.l[s]++;
    if (ok) { x.landed++; if (!x.queue.includes(1)) x.queue = [...x.queue, 1]; }
    drain(x); return true;
  }],
  sideStop: [[0], [1], (x, s) => { if (x.s[s] !== 'running') return false; x.s[s] = 'stopped'; drain(x); return true; }],
  undo: [[0], [1], (x, s) => { if (x.s[s] !== 'running') return false; x.s[s] = 'undone'; x.queue = [...x.queue, 0]; drain(x); return true; }],
  mainFinish: [[true], [false], (x, ok) => {
    if (!x.mainBusy) return false;
    if ((x.turnIsFold || FIXED) && ok) x.modelSaw = Math.max(x.modelSaw, x.turnTakes);
    x.lastOk = ok;
    x.mainBusy = false; x.turnIsFold = false; drain(x); return true;
  }],
};

const rules = {
  landsOnce: (x) => x.l[0] <= 1 && x.l[1] <= 1,
  // Quiet after a successful main turn: the model has every answer the chat shows. (After a failed turn they wait for the next one.)
  noAnswerLost: (x) => !x.lastOk || x.mainBusy || x.queue.length > 0 || x.s.includes('running') || x.modelSaw === x.landed,
};

const key = (x) => JSON.stringify(x);
const seen = new Map([[key(init), null]]);
const todo = [init];
const broken = {};
while (todo.length) {
  const x = todo.shift();
  for (const [name, spec] of Object.entries(actions)) {
    const fn = spec.at(-1);
    for (const args of spec.slice(0, -1)) {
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
  for (let k = broken[r]; seen.get(k); k = seen.get(k).from) path.unshift(`${seen.get(k).step}  ->  ${k}`);
  console.log(`FAIL ${r}:\n  ${path.map((p, i) => `${i + 1}. ${p}`).join('\n  ')}`);
}

if (Object.keys(broken).length) process.exit(1);
