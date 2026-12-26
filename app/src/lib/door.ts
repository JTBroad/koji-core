import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import { appendMessage, getChat } from './chats';
import { notify } from './push';

// The door: a tiny MCP server (tools another AI can call) so an outside bot, like Grok Bot, can hand things to Koji.
// It has its own port and its own key, and is off by default. It only takes things in: no tool reads Koji's files, and
// the one model run an arrival can start is a short reply with no tools (door-reply.ts). Reached over the tailnet only, at https://<machine>.<tailnet>.ts.net:8444/mcp.
//   state/door.json         the switch, the key, and the bot's webhook (secrets, not in git)
//   state/door/jobs/*.json  jobs sent with app/grok.mjs, with their result once it's in
//   state/door/notes/*.json things the bot learned; the dream cycle reads them as data

const FILE = path.join(STATE_DIR, 'door.json');
const DIR = path.join(STATE_DIR, 'door');
const JOBS = path.join(DIR, 'jobs'), NOTES = path.join(DIR, 'notes');
const MAX_BODY = 64 * 1024, PER_HOUR = 60, KEEP_DAYS = 90;
export const doorPort = () => Number(process.env.DOOR_PORT || Number(process.env.PORT || 4321) + 20);
export const doorHttps = () => Number(process.env.DOOR_HTTPS_PORT || 8444);

export interface DoorFile { enabled: boolean; reply?: boolean; token: string; webhook?: { url: string; key: string } }
export interface DoorJob { id: string; title: string; do: string; limits: string; chat?: string; created: string; result?: { outcome: string; text: string; time: string } }
export interface DoorNote { text: string; about: string; time: string }

export function doorFile(): DoorFile {
  const f = readJson<Partial<DoorFile>>(FILE, {});
  if (f.token) return { enabled: false, ...f } as DoorFile;
  const made = { ...f, enabled: false, token: crypto.randomBytes(32).toString('base64url') };
  writeJson(FILE, made);
  return made;
}

const list = <T>(dir: string): T[] => {
  try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse().map((f) => readJson<T | null>(path.join(dir, f), null)).filter(Boolean) as T[]; }
  catch { return []; }
};
export const doorJobs = () => list<DoorJob>(JOBS).sort((a, b) => b.created.localeCompare(a.created));
export const doorNotes = () => list<DoorNote>(NOTES);

const TOOLS = [
  {
    name: 'report_result',
    description: 'Report how a job from Koji went. Call it once per job, also when the job failed or could not be done.',
    inputSchema: {
      type: 'object', required: ['job', 'outcome', 'summary'], additionalProperties: false,
      properties: {
        job: { type: 'string', description: 'The job id Koji sent' },
        outcome: { type: 'string', enum: ['done', 'partly', 'failed'] },
        summary: { type: 'string', description: 'What happened: facts, dates, names, numbers, and what is left to do. For a phone call, what was agreed.' },
      },
    },
  },
  {
    name: 'leave_note',
    description: 'Tell Koji one lasting thing you learned about the user: a decision, a preference, a plan, a fact. One idea per note. Never passwords, card numbers or codes.',
    inputSchema: {
      type: 'object', required: ['text'], additionalProperties: false,
      properties: { text: { type: 'string', description: 'The fact, in one to three sentences' }, about: { type: 'string', description: 'Topic, in a few words' } },
    },
  },
];

let writes: number[] = [];
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim().slice(0, max) : '');

/** Run one tool. Throws with a message the bot can act on. */
function callTool(name: string, a: any): string {
  if (!TOOLS.some((t) => t.name === name)) throw new Error(`No tool named ${String(name).slice(0, 40)}.`);
  const now = Date.now();
  writes = writes.filter((t) => now - t < 3_600_000);
  if (writes.length >= PER_HOUR) throw new Error('Too many calls this hour. Try again later.');
  const time = new Date(now).toISOString();
  if (name === 'leave_note') {
    const text = clean(a?.text, 2000);
    if (!text) throw new Error('text is empty.');
    writes.push(now);
    writeJson(path.join(NOTES, `${time.replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}.json`), { text, about: clean(a?.about, 100), time } satisfies DoorNote);
    return 'Saved. Koji looks at notes in its next dream cycle.';
  }
  const id = clean(a?.job, 60), text = clean(a?.summary, 8000);
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error('job is not a valid job id.');
  const file = path.join(JOBS, `${id}.json`);
  const job = readJson<DoorJob | null>(file, null);
  if (!job) throw new Error('No job with that id. Use the id Koji sent.');
  if (job.result) throw new Error('That job already has a result.');
  if (!['done', 'partly', 'failed'].includes(a?.outcome)) throw new Error('outcome must be done, partly or failed.');
  if (!text) throw new Error('summary is empty.');
  writes.push(now);
  writeJson(file, { ...job, result: { outcome: a.outcome, text, time } });
  // A note in the chat that asked: shown to the user, never sent to a model that has tools.
  if (job.chat && getChat(job.chat)) {
    appendMessage(job.chat, { time, role: 'note', text: `Grok Bot on "${job.title}" (${a.outcome}):\n\n${text}` });
    live.onNote?.({ ...job, result: { outcome: a.outcome, text, time } }); // show it, and reply
  }
  notify(`Grok Bot: ${job.title}`, `${a.outcome}. ${text.slice(0, 140)}`, job.chat ? `/chat?id=${job.chat}` : '/#setup').catch(() => {});
  return 'Got it. Koji has the result.';
}

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];

function handle(m: any): object | null {
  const ok = (result: object) => ({ jsonrpc: '2.0', id: m.id, result });
  const bad = (code: number, message: string) => ({ jsonrpc: '2.0', id: m?.id ?? null, error: { code, message } });
  if (!m || Array.isArray(m) || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return bad(-32600, 'Not a JSON-RPC request.');
  if (m.id === undefined) return null; // a notification: nothing to answer
  switch (m.method) {
    case 'initialize':
      return ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'koji', version: '1' } });
    case 'ping': return ok({});
    case 'tools/list': return ok({ tools: TOOLS });
    case 'tools/call':
      try { return ok({ content: [{ type: 'text', text: callTool(m.params?.name, m.params?.arguments) }] }); }
      catch (e) { return ok({ isError: true, content: [{ type: 'text', text: (e as Error).message }] }); }
    default: return bad(-32601, 'Method not found.');
  }
}

const same = (a: string, b: string) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());

function onRequest(req: http.IncomingMessage, res: http.ServerResponse) {
  const send = (status: number, body?: object) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(body ? JSON.stringify(body) : undefined);
  };
  if ((req.url ?? '').split('?')[0] !== '/mcp') return send(404);
  if (req.headers.origin) return send(403); // no browser has business here
  const key = /^Bearer (.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
  if (!same(key, doorFile().token)) return send(401, { error: 'bad key' });
  if (req.method !== 'POST') return send(405);
  let size = 0;
  const parts: Buffer[] = [];
  req.on('data', (c: Buffer) => {
    size += c.length;
    if (size > MAX_BODY) { if (!res.headersSent) send(413); req.destroy(); } else parts.push(c);
  });
  req.on('end', () => {
    if (res.headersSent) return;
    let m: any;
    try { m = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON.' } }); }
    const answer = handle(m);
    if (answer) send(200, answer); else send(202);
  });
}

const g = globalThis as unknown as { __kojiDoor?: { server: http.Server | null; problem: string; address: string; onNote?: (job: DoorJob) => void } };
const live = (g.__kojiDoor ??= { server: null, problem: '', address: '' });

const tailscale = (args: string[]) => new Promise<string>((resolve, reject) =>
  execFile('tailscale', args, { windowsHide: true, timeout: 15_000 }, (e, out, err) => (e ? reject(new Error((err || e.message).trim().slice(0, 200))) : resolve(out))));

function listen(): Promise<void> {
  if (live.server) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = http.createServer(onRequest);
    s.requestTimeout = 15_000;
    s.once('error', reject);
    s.listen(doorPort(), '127.0.0.1', () => { live.server = s; resolve(); });
  });
}

/** Open or close the door: the local port and its tailnet address move together. */
export async function setDoor(on: boolean, opts: { serve?: boolean } = {}): Promise<void> {
  const serve = opts.serve ?? true;
  writeJson(FILE, { ...doorFile(), enabled: on });
  live.problem = '';
  if (!on) {
    live.server?.close();
    live.server?.closeAllConnections();
    live.server = null;
    live.address = '';
    if (serve) await tailscale(['serve', `--https=${doorHttps()}`, 'off']).catch(() => {}); // already off is fine
    return;
  }
  try {
    await listen();
    if (serve) {
      const name = String(JSON.parse(await tailscale(['status', '--json'])).Self?.DNSName ?? '').replace(/\.$/, '');
      if (!name) throw new Error('This computer has no tailnet name. Is Tailscale signed in?');
      await tailscale(['serve', '--bg', `--https=${doorHttps()}`, `http://127.0.0.1:${doorPort()}`]);
      live.address = `https://${name}:${doorHttps()}/mcp`;
    }
  } catch (e) { live.problem = (e as Error).message; }
}

/** Who to tell when a result lands in a chat. */
export function onDoorNote(fn: (job: DoorJob) => void) { live.onNote = fn; }

/** The switch for the short reply to a result (on unless turned off). */
export function setDoorReply(on: boolean) { writeJson(FILE, { ...doorFile(), reply: on }); }

/** At app start: reopen it if it was on, and drop jobs and notes older than KEEP_DAYS. */
export function startDoor() {
  for (const dir of [JOBS, NOTES]) {
    try { for (const f of fs.readdirSync(dir)) if (Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > KEEP_DAYS * 86_400_000) fs.unlinkSync(path.join(dir, f)); } catch { /* none yet */ }
  }
  if (readJson<Partial<DoorFile>>(FILE, {}).enabled) setDoor(true).catch(() => {});
}

export function newToken() { writeJson(FILE, { ...doorFile(), token: crypto.randomBytes(32).toString('base64url') }); }

export function setWebhook(url: string, key: string): string | null {
  if (!url && !key) { const { webhook: _w, ...rest } = doorFile(); writeJson(FILE, rest); return null; }
  try { if (new URL(url).protocol !== 'https:') return 'The webhook address must start with https://.'; } catch { return 'That is not a web address.'; }
  if (!key.trim()) return 'The webhook needs its key too.';
  writeJson(FILE, { ...doorFile(), webhook: { url, key: key.trim().replace(/^(Authorization:\s*)?Bearer\s+/i, '') } });
  return null;
}

export function doorStatus() {
  const f = doorFile();
  return {
    enabled: f.enabled, reply: f.reply !== false, open: !!live.server, address: live.address, problem: live.problem, webhook: !!f.webhook, notes: doorNotes().length,
    jobs: doorJobs().slice(0, 5).map((j) => ({ id: j.id, title: j.title, created: j.created, outcome: j.result?.outcome ?? null })),
  };
}

/** Send a job to the bot: save it, then call its webhook. Returns the job id. */
export async function sendJob(j: { title: string; do: string; limits?: string; chat?: string }): Promise<string> {
  const { webhook } = doorFile();
  if (!webhook) throw new Error('No Grok Bot webhook saved yet. Add it on Status, Setup, Grok Bot.');
  const job: DoorJob = { id: `${new Date().toISOString().slice(0, 10)}-${crypto.randomBytes(5).toString('hex')}`, title: j.title, do: j.do, limits: j.limits ?? '', chat: j.chat, created: new Date().toISOString() };
  const file = path.join(JOBS, `${job.id}.json`);
  ensureDir(JOBS);
  writeJson(file, job);
  try {
    const r = await fetch(webhook.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${webhook.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ job: job.id, title: job.title, do: job.do, limits: job.limits || 'Ask before anything that spends money, signs up, or contacts someone.', report: 'When finished or stuck, call the report_result tool on the koji connector with this job id.' }),
    });
    if (r.status !== 200) throw new Error(`Grok Bot's webhook answered ${r.status}. Check that the routine isn't paused and the key is current.`);
  } catch (e) { fs.rmSync(file, { force: true }); throw e; }
  return job.id;
}
