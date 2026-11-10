// Live smoke test: does each enabled harness, started by the running app, answer as Koji?
// Run the app first (node app/up.mjs), then: node app/harness-smoke.mjs
// Mints a session cookie from state/auth.json (never printed), asks one cheap question per harness,
// and deletes the test chats. Exit code 0 unless something failed. Usage limits count as skipped.
// Also checks the failure paths (bad login, app down, malformed requests); those cost nothing.
// node app/harness-smoke.mjs --failures   runs only the failure paths (no model call).
// node app/harness-smoke.mjs --only pi     asks just that harness (skipped if it is turned off).
// node app/harness-smoke.mjs --dry [--only pi]   says what a live run would do and what blocks it. No model call, no chat.
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const STATE = new URL('../state/', import.meta.url);
const PORT = Number(process.env.PORT || JSON.parse(fs.readFileSync(new URL('app.json', STATE), 'utf8')).port || 4321);
const secret = JSON.parse(fs.readFileSync(new URL('auth.json', STATE), 'utf8')).secret;
const exp = String(Date.now() + 3600_000);
const cookie = `koji_session_${PORT}=${exp}.${crypto.createHmac('sha256', secret).update(exp).digest('base64url')}`;
const BASE = `http://127.0.0.1:${PORT}`;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (path, method = 'GET', body, headers = { cookie }, base = BASE) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
};

// Known facts come from the Who section of brain/user.md at run time, so no names live in this file. Loose on purpose:
// Koji by name, plus one fact (a **bold** term, a proper noun mid-sentence, or the job title).
const who = fs.readFileSync(new URL('../brain/user.md', import.meta.url), 'utf8').match(/^## Who\r?\n([\s\S]*?)^## /m)?.[1] ?? '';
const facts = [...new Set([...who.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]).concat(who.match(/(?<=[a-z,(] )[A-Z][a-z]{3,}/g) ?? []))];
const KNOWS_USER = new RegExp([...facts.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'software engineer', 'senior'].join('|'), 'i');
const cheapest = (models) => models.find((m) => /haiku/i.test(m)) || models.find((m) => /mini|flash|small/i.test(m)) || models[0];

const first = await call('/api/chats').catch((e) => ({ status: `no answer (${e.cause?.code || e.message})` }));
if (first.status !== 200) {
  console.log(`fail | app at ${BASE}: ${first.status}. Is it running (node app/up.mjs)?`);
  process.exit(1);
}


// Failure paths. Each one must be refused cleanly: the right status and a readable error, never a crash or a hang.
async function failurePaths(chats) {
  let bad = 0;
  const check = (name, ok, got) => { if (!ok) bad++; console.log(`failure-path ${ok ? 'ok' : 'fail'} | ${name}${ok ? '' : ` | got ${got}`}`); };
  const sig = (e) => crypto.createHmac('sha256', secret).update(e).digest('base64url');
  const named = (r, status, msg) => r.status === status && (!msg || msg.test(r.data?.error ?? ''));
  const show = (r) => `${r.status} ${JSON.stringify(r.data)}`;
  const name = `koji_session_${PORT}`;
  const post = (body, headers = { cookie }) => call('/api/chats', 'POST', body, headers);

  // Bad token: no cookie, forged signature, expired but correctly signed, junk. All must be 401 "login required".
  const past = String(Date.now() - 1000);
  for (const [label, c] of [
    ['no cookie', null],
    ['forged signature', `${name}=${exp}.${sig('0')}`],
    ['expired token', `${name}=${past}.${sig(past)}`],
    ['junk token', `${name}=not-a-token`],
    ['non-ASCII token', `${name}=${exp}.%E2%9C%93`],
  ]) {
    const r = await call('/api/chats', 'GET', undefined, c ? { cookie: c } : {});
    check(`bad token (${label}) is refused`, named(r, 401, /login required/), show(r));
  }
  const noCookiePost = await post({ action: 'create', harness: 'claude' }, {});
  check('bad token cannot create a chat', named(noCookiePost, 401, /login required/), show(noCookiePost));

  // App down: a port nothing listens on. Must fail fast with a connection error, not hang.
  const spare = await new Promise((res) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
  const t0 = Date.now();
  const down = await call('/api/chats', 'GET', undefined, { cookie }, `http://127.0.0.1:${spare}`).then(() => null, (e) => e);
  check('app down gives a connection error, fast', down && Date.now() - t0 < 5000, down ? `${Date.now() - t0} ms` : 'it answered');

  // Malformed requests, with a good login. None may create a chat.
  const bounce = [
    ['invalid JSON body', () => post('{not json', { cookie }), 400, /unknown action/],
    ['empty body', () => post('', { cookie }), 400, /unknown action/],
    ['unknown action', () => post({ action: 'nope' }), 400, /unknown action/],
    ['create with unknown harness', () => post({ action: 'create', harness: 'emacs' }), 400, /unknown harness/i],
    ['create with a folder that does not exist', () => post({ action: 'create', harness: 'claude', folder: '/no/such/folder/koji-smoke' }), 400],
    ['send to a missing chat', () => post({ action: 'send', id: 'nope', message: 'hi' }), 404, /not found/i],
    ['send with no id', () => post({ action: 'send', message: 'hi' }), 404, /not found/i],
    ['get a missing chat', () => call('/api/chats/nope'), 404, /not found/i],
    ['delete a missing chat', () => call('/api/chats/nope', 'DELETE'), 404, /not found/i],
    ['POST from an untrusted origin', () => post({ action: 'archive', ids: [] }, { cookie, origin: 'https://evil.example' }), 403, /untrusted origin/],
  ];
  for (const [label, run, status, msg] of bounce) {
    const r = await run();
    check(`${label} is refused`, named(r, status, msg), show(r));
  }
  // An empty message to a real chat (needs a harness that is on; create makes no model call).
  const h = chats.harnesses.find((x) => x.enabled && x.available);
  if (h) {
    const made = await post({ action: 'create', harness: h.id, model: cheapest(h.models) });
    const id = made.data?.chat?.id;
    if (id) {
      const empty = await post({ action: 'send', id, message: '   ' });
      check('send with a blank message is refused', named(empty, 400, /empty message/i), show(empty));
      await call(`/api/chats/${id}`, 'DELETE');
    }
  } else console.log('failure-path skipped | blank message: no harness is on');

  // Nothing above may have left a chat behind.
  const after = await call('/api/chats');
  check('no chat left behind', after.data?.chats?.length === chats.chats.length, `${after.data?.chats?.length} chats, was ${chats.chats.length}`);
  return bad;
}

const argv = process.argv;
const onlyAt = argv.indexOf('--only');
const only = onlyAt > 0 ? argv[onlyAt + 1] : null;
const dry = argv.includes('--dry');
const pickable = first.data.harnesses.filter((h) => !only || h.id === only);
if (only && !pickable.length) {
  console.log(`fail | --only ${only}: unknown harness (have ${first.data.harnesses.map((h) => h.id).join(', ')})`);
  process.exit(1);
}

// Dry run: say what a live run would do and what stops it. Nothing is created or sent.
if (dry) {
  const piLogin = () => {
    try { if (Object.keys(JSON.parse(fs.readFileSync(path.join(os.homedir(), '.pi', 'agent', 'auth.json'), 'utf8'))).length) return true; } catch {}
    return Boolean(process.env.ANTHROPIC_API_KEY);
  };
  let blocked = 0;
  for (const h of pickable) {
    const stops = [
      !h.enabled && 'turned off (Settings → Harnesses)',
      h.enabled && !h.available && (h.why || 'not available'),
      h.id === 'pi' && !piLogin() && 'no login (run pi, then /login)',
    ].filter(Boolean);
    const why = stops.join(' + ');
    if (why) blocked++;
    console.log(`${h.id} ${why ? `blocked | ${why}` : `ready | would ask ${cheapest(h.models)} one question, then delete the chat`}`);
  }
  console.log(`dry run | no model call, no chat made | ${blocked ? `${blocked} blocked` : 'all ready'}`);
  process.exit(0);
}

let failed = await failurePaths(first.data);
if (argv.includes('--failures')) process.exit(failed ? 1 : 0);
for (const h of pickable) {
  if (!h.enabled || !h.available) {
    console.log(`${h.id} skipped | ${!h.enabled ? 'turned off' : h.why || 'not available'}`);
    continue;
  }
  const model = cheapest(h.models);
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 1000);
  const made = await call('/api/chats', 'POST', { action: 'create', harness: h.id, model });
  const id = made.data?.chat?.id;
  if (!id) { failed++; console.log(`${h.id} fail | ${model} | create: ${made.data?.error}`); continue; }
  try {
    const sent = await call('/api/chats', 'POST', { action: 'send', id, message: 'In one line: who are you, and who am I?' });
    if (!sent.data?.ok) { failed++; console.log(`${h.id} fail | ${model} | send: ${sent.data?.error}`); continue; }
    let last, chat;
    while (Date.now() - t0 < 120_000) {
      await wait(3000);
      const r = (await call(`/api/chats/${id}`)).data;
      chat = r?.chat;
      last = r?.messages?.at(-1);
      if (last && (last.role === 'assistant' || last.role === 'error')) break;
      last = null;
    }
    const cost = `$${(chat?.costUsd ?? 0).toFixed(4)}`;
    if (!last) { failed++; console.log(`${h.id} fail | ${model} | no reply in 120 s | ${cost}`); continue; }
    if (last.role === 'error') {
      if (last.limited) console.log(`${h.id} skipped | ${model} | usage limit | ${secs()}s`);
      else { failed++; console.log(`${h.id} fail | ${model} | error: ${last.text} | ${secs()}s`); }
      continue;
    }
    const ok = /koji/i.test(last.text) && KNOWS_USER.test(last.text);
    if (!ok) failed++;
    console.log(`${h.id} ${ok ? 'ok' : 'fail'} | ${model} | ${cost} | ${secs()}s${ok ? '' : ` | reply: ${last.text}`}`);
  } finally {
    // The chat may still be wrapping up its turn; retry the delete briefly.
    for (let i = 0; i < 10; i++) { if ((await call(`/api/chats/${id}`, 'DELETE')).status !== 409) break; await wait(1500); }
  }
}
process.exit(failed ? 1 : 0);
