import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, KOJI_HOME, readJson, writeJson } from './paths';
import { getControl, type HeartbeatSettings } from './control';
import { listInbox, type InboxItem } from './inbox';
import { holdReason, listProjects, nextTask } from './projects';
import { readRuns, type Run } from './runs';
import { itemHash } from './scan';
import { lastUserActivity } from './activity';

// Heartbeat: Koji's own initiative, on a schedule Koji picks.
// 1) The app builds a digest for free. 2) A tiny Haiku "gate" (no tools, no Koji files) decides
// BEAT_OK or DO. 3) Only on DO does a real Sonnet beat run (heartbeat skill). Both name the next beat.

interface HeartbeatState {
  nextAt: string | null; // when the next gate runs
  reason: string; // why then (Koji's note to self)
  lastGate: { at: string; decision: 'ok' | 'do' | 'error'; intent?: string } | null;
  streak?: number; // back-to-back "more ready" beats; capped so Koji can't loop forever
}

/** Most back-to-back beats before Koji falls back to the min-hours wait. */
export const MAX_STREAK = 6;
/** Most beats the gate may start side by side. */
export const MAX_PARALLEL = 3;

const FILE = path.join(STATE_DIR, 'heartbeat.json');
export const loadHeartbeat = (): HeartbeatState => readJson<HeartbeatState>(FILE, { nextAt: null, reason: '', lastGate: null });
export const saveHeartbeat = (patch: Partial<HeartbeatState>) => writeJson(FILE, { ...loadHeartbeat(), ...patch });

/** Schedule the next beat `hours` from now, clamped to the user's min/max. */
export function scheduleNext(hours: number | null, reason: string) {
  const s = getControl().heartbeat;
  const h = Math.min(Math.max(hours ?? 6, s.minHours), s.maxHours);
  saveHeartbeat({ nextAt: new Date(Date.now() + h * 3600_000).toISOString(), reason });
}

/** More work is ready: gate again on the next tick (within a minute), ignoring min hours, up to MAX_STREAK times in a row. */
export function chainNext(reason: string) {
  const streak = (loadHeartbeat().streak ?? 0) + 1;
  if (streak > MAX_STREAK) {
    saveHeartbeat({ streak: 0 });
    scheduleNext(null, `${MAX_STREAK} beats in a row; taking a break`);
    return;
  }
  saveHeartbeat({ nextAt: new Date().toISOString(), reason: reason || 'more work ready', streak });
}

function localParts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { label: `${p.weekday} ${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`, minutes: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h % 24) * 60 + (m || 0);
};

/** Quiet hours: Koji may work, but nothing that reaches the user (nudges) gets created. */
export function isQuiet(s: HeartbeatSettings, d = new Date()): boolean {
  const now = localParts(d, s.timeZone).minutes, a = toMin(s.quietStart), b = toMin(s.quietEnd);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

const ago = (t: number | null) => {
  if (!t) return 'unknown';
  const h = (Date.now() - t) / 3600_000;
  return h < 1 ? `${Math.round(h * 60)} min ago` : h < 48 ? `${Math.round(h)} h ago` : `${Math.round(h / 24)} days ago`;
};

const daysSince = (ymd: string) => (ymd ? Math.max(0, Math.round((Date.now() - new Date(ymd + 'T12:00:00').getTime()) / 86400_000)) : 0);

/** The user and Koji last talked about it in its thread, and nothing on the task has changed since: no work for a beat. */
export function settledInThread(slug: string, runs: Run[] = readRuns()): boolean {
  const last = runs.filter((r) => r.task === slug || (r.job === 'beat' && r.items?.includes(slug))).pop();
  return !!last?.left && last.left === itemHash(slug);
}

/** Koji already looked at the task (a beat, or a turn in its thread) and its file hasn't changed since: a beat would only look again. */
export function nothingNew(slug: string, runs: Run[] = readRuns()): boolean {
  if (settledInThread(slug, runs)) return true;
  const last = runs.filter((r) => r.job === 'beat' && r.items?.includes(slug)).pop();
  try { return !!last && new Date(last.started).getTime() > fs.statSync(path.join(KOJI_HOME, 'inbox', `${slug}.md`)).mtimeMs; } catch { return true; }
}

/** Koji items that can move now without the user: open, for Koji, not parked or waiting on another task, not
 *  stuck (a beat ran on it and left its file unchanged). One per project path so side-by-side beats never edit the
 *  same code; within a path, the item that waited longest goes first, so projects take turns. The app starts these
 *  without asking the gate: pending items must not hold up other work. `skip`: items with a message waiting in their thread. */
export function readyItems(skip: Set<string> = new Set()): InboxItem[] {
  const all = listInbox();
  const plist = listProjects();
  const runs = readRuns();
  const beats = runs.filter((r) => r.job === 'beat');
  const lastBeat = (slug: string) => {
    const r = beats.filter((x) => x.items?.includes(slug)).pop();
    return r ? new Date(r.started).getTime() : 0;
  };
  const paths = new Set<string>();
  const out: InboxItem[] = [];
  const open = all.filter((x) => x.status === 'open' && x.for === 'koji');
  for (const i of open.sort((a, b) => lastBeat(a.slug) - lastBeat(b.slug) || a.created.localeCompare(b.created))) {
    if (skip.has(i.slug) || holdReason(i, all, plist) || nothingNew(i.slug, runs)) continue; // nothing new: wait until the item changes
    const where = plist.find((p) => p.name === i.extra?.project)?.path || KOJI_HOME;
    if (paths.has(where)) continue;
    paths.add(where);
    out.push(i);
    if (out.length >= MAX_PARALLEL) break;
  }
  return out;
}

/** Everything the gate needs, gathered without any model call. */
export function buildDigest(): string {
  const s = getControl().heartbeat;
  const now = new Date();
  const quiet = isQuiet(s, now);
  const open = listInbox().filter((i) => i.status === 'open');
  const nudgesToday = listInbox().filter((i) => i.from === 'heartbeat' && i.created === now.toLocaleDateString('en-CA')).length;
  let daily: string[] = [];
  try {
    daily = fs.readFileSync(path.join(KOJI_HOME, 'memory', 'daily.md'), 'utf8')
      .split(/\r?\n/).filter((l) => /^##\s+\d{4}-/.test(l)).map((l) => l.replace(/^##\s+/, ''));
  } catch { /* none */ }
  const beats = readRuns().filter((r) => r.job === 'beat').slice(-3);
  const ownOpen = open.filter((i) => i.from === 'heartbeat').length;
  let goals: string[] = [];
  try {
    const g = fs.readFileSync(path.join(KOJI_HOME, 'GOALS.md'), 'utf8');
    const section = g.split(/^## The Goals\s*$/m)[1]?.split(/^## /m)[0] ?? '';
    // Goals may be "1. **Bold**" or plain "- text" bullets; the gate has no tools, so it only sees what lands here.
    // A goal marked "(closed <date>)" is finished: leave it out, but keep the others' numbers (items cite them).
    goals = [...section.matchAll(/^(?:\d+\.|[-*])\s+(.+)$/gm)].flatMap((m, n) => {
      if (/\(closed \d{4}-\d{2}-\d{2}/.test(m[1])) return [];
      const bold = m[1].match(/\*\*(.+?)\*\*/);
      const t = (bold ? bold[1] : m[1]).replace(/`/g, '').trim();
      return [`${n + 1}) ${t.length > 160 ? t.slice(0, 157) + '...' : t}`];
    });
  } catch { /* none */ }
  // Active projects and their next task (oldest open item of the project that isn't blocked).
  const all = listInbox();
  const plist = listProjects();
  const projects = plist.filter((p) => p.status === 'active').flatMap((p) => {
    const n = nextTask(p.name, all);
    return n ? [`${p.name} → ${n.title.slice(0, 70)}${n.for === 'user' ? ' (waiting on user)' : ''}`] : [];
  });
  // A beat's summary is frozen when it ends, so "part 4 held" still reads as open work after a later beat finished the
  // item (the gate restarted one that way on 2026-12-09). Say so when the item is done or gone.
  const over = (b: { items?: string[] }) => {
    const slug = b.items?.[0];
    return slug && !all.some((x) => x.slug === slug && x.status !== 'done') ? ' [item finished since, nothing left to do]' : '';
  };
  const last = (job: string) => { const r = readRuns().filter((x) => x.job === job && x.result === 'success').pop(); return r?.ended ? ago(new Date(r.ended).getTime()) : 'never'; };
  const st = loadHeartbeat();
  // Routine checks (memory/routine-checks.md) only run inside a beat, so the gate must see when one is due. A check's
  // script keeps state/<name>watch.json as {since, everyDays?}: it is due once `since` is older than everyDays (7 if unset).
  let watches: string[] = [];
  try { watches = fs.readdirSync(STATE_DIR).filter((f) => f.endsWith('watch.json')); } catch { /* no state yet */ }
  const due = watches.flatMap((f) => {
    const w = readJson<{ since?: string; everyDays?: number }>(path.join(STATE_DIR, f), {});
    const t = w.since ? new Date(w.since).getTime() : NaN;
    return Number.isFinite(t) && Date.now() - t > (w.everyDays ?? 7) * 86400_000 ? [`${f.replace(/\.json$/, '')} (last run ${ago(t)})`] : [];
  });
  return [
    `Now: ${localParts(now, s.timeZone).label} (${s.timeZone}). Quiet hours (${s.quietStart}–${s.quietEnd}): ${quiet ? 'YES, no nudges now' : 'no'}.`,
    `User last active: ${ago(lastUserActivity())}.`,
    `Inbox open (${open.length}):`,
    ...open.map((i) => {
      const lastUpd = i.updates[i.updates.length - 1] ?? '';
      const who = /\(user\)/.test(lastUpd) ? 'user' : 'koji';
      const note = lastUpd.replace(/^\S+\s+(\((user|koji)\):\s*)?/, '').slice(0, 90);
      const hold = holdReason(i, all, plist) ?? (i.for === 'koji' && settledInThread(i.slug) ? 'answered in its thread, nothing new' : null);
      return `- [${i.for === 'user' ? 'waiting on user' : 'for Koji'}, ${daysSince(i.created)} d old${i.from ? ', ' + i.from + ' task' : ''}${hold ? ', parked: ' + hold : ''}] ${i.title} (inbox/${i.slug}.md) | last (${who}): ${note}`;
    }),
    `Koji's own open tasks (from: heartbeat): ${ownOpen} of max 3.`,
    `Agreed goals (GOALS.md): ${goals.length ? goals.join(' ') : 'see GOALS.md'}.`,
    `Active projects with a next task (projects/): ${projects.length ? projects.join('; ') : 'none'}.`,
    `Items filed by heartbeat today: ${nudgesToday}.`,
    `daily.md open captures: ${daily.length}${daily.length ? ' (' + daily.slice(-3).join('; ') + ')' : ''}.`,
    `Routine checks due: ${due.length ? due.join('; ') : 'none'}.`,
    `Recent beats: ${beats.length ? beats.map((b) => `${b.ended ? ago(new Date(b.ended).getTime()) : '?'}: ${(b.summary ?? '').slice(0, 80)}${over(b)}`).join(' | ') : 'none yet'}.`,
    `Last dream cycle: ${last('dream')}. Last improvement cycle: ${last('improve')}.`,
    `Your note to self from last time: ${st.reason || 'none'}.`,
  ].join('\n');
}

// Rules are an ordered list because Haiku 5.5 skipped the goal-step rule when it was a trailing clause (evals/out/gate, 2026-10-08).
export const GATE_SYSTEM =
  "You are the heartbeat gate for Koji, a companion AI that uses beats to make real progress on its own. Decide in this order and stop at the first match:\n" +
  "1. DO if a routine check is due: DO: run the routine checks.\n" +
  "2. DO if an open item is for Koji and is not parked, blocked, or waiting on the user.\n" +
  "3. DO if one of Koji's own open tasks has a next step Koji can take without the user.\n" +
  "4. DO if an active project listed has a next task that is not waiting on the user.\n" +
  "5. If Koji's own open tasks are fewer than 3 (for example 0, 1, or 2 of max 3): DO a next step toward one of the agreed goals listed. Items waiting on the user do not block this step.\n" +
  "6. Otherwise BEAT_OK. This includes everything parked, blocked, waiting on the user, or just worked on with nothing new.\n" +
  "Parallel: when two or three DO steps are fully independent (different items or projects, no shared files, neither needs the other's result), put each on its own DO: line, at most 3. When unsure, just one.\n" +
  "When the step is an open item, name it as inbox/<slug>.md in the DO line: the app then runs the beat on that item's own model and effort. Prefer an open item with a planned next step over re-checking something a recent beat already checked (see Recent beats).\n" +
  "Dream and improvement cycles are started by the app on its own schedule. Never DO a cycle, and never treat 'Last cycle: N h ago' as work.\n" +
  "Waiting or deferring is never DO. During quiet hours, DO is fine for work that does not need the user. Reply in exactly two lines. Line 1: BEAT_OK, or DO: <the one concrete step>. Line 2: NEXT: <hours> <short reason>, choosing hours yourself (soon if mid-task, later if waiting or idle).";

export const gatePrompt = (digest: string) => `${digest}\n\nAnything worth a full run now?`;

export function parseGate(text: string): { decision: 'ok' | 'do'; intent?: string; intents: string[]; nextHours: number | null; reason: string } {
  // "DO: none" means no work (seen from Haiku 5.5 at medium)
  const intents = [...text.matchAll(/^\s*DO:(?!\s*none\b)\s*(.+)$/gim)].map((m) => m[1].trim()).slice(0, MAX_PARALLEL);
  const next = parseNext(text);
  return intents.length ? { decision: 'do', intent: intents[0], intents, ...next } : { decision: 'ok', intents, ...next };
}

/** True when a DO line names inbox items and every one is open, waiting on the user, with no reply yet. The gate model
 *  sometimes picks these against its rules; a beat on one can only repeat the question. */
export function waitsOnUser(intent: string, items: InboxItem[] = listInbox()): boolean {
  const named = [...intent.matchAll(/inbox\/([a-z0-9-]+)\.md/g)].map((m) => items.find((i) => i.slug === m[1]));
  return named.length > 0 && named.every((i) => i?.status === 'open' && (settledInThread(i.slug) || (i.for === 'user' && !/\(user\)/.test(i.updates[i.updates.length - 1] ?? ''))));
}

/** "NEXT: 6 check whether the budget got answered" -> hours + reason. */
export function parseNext(text: string): { nextHours: number | null; reason: string } {
  const m = text.match(/NEXT:\s*([\d.]+)\s*h?(?:ours?)?\s*[-–—:]?\s*(.*)$/im);
  return m ? { nextHours: Number(m[1]), reason: m[2].trim().slice(0, 200) } : { nextHours: null, reason: '' };
}

export function beatPrompt(intent: string, digest: string, quiet: boolean, siblings: string[] = []): string {
  return [
    "Run a heartbeat now, using the heartbeat skill. This is your own working time, started by the Koji app (unattended).",
    `Intent: ${intent}`,
    siblings.length ? `Other beats are running beside you right now, on: ${siblings.join(' | ')}. Stay off their items and files, and commit only your own files by path.` : '',
    quiet ? 'It is quiet hours: do the work, but do NOT file nudges for the user right now.' : '',
    'Context (built by the app):',
    digest,
    'Tag inbox update lines (koji). Commit with a message starting "heartbeat:".',
    'End your final reply with one line: NEXT: <hours 1-24> <why then>. Use NEXT: 0 when more work is ready to start right now (the app starts the next beat within a minute).',
    "Before you write NEXT, re-read the open list in the digest. If any item for Koji is not parked and not waiting on the user, answer NEXT: 0. That includes an item that asks for a different model than yours: the next gate will name it and the app runs it on that model. Don't pick a wait because you finished a small step.",
  ].filter(Boolean).join('\n');
}

/** The 2-week trial scorecard: is the beat time producing progress the user values? */
export function scorecard(days = 14) {
  const since = Date.now() - days * 86400_000;
  const recent = (r: { started: string }) => new Date(r.started).getTime() >= since;
  const beats = readRuns().filter((r) => r.job === 'beat' && recent(r));
  const gates = readRuns().filter((r) => r.job === 'gate' && recent(r));
  const created = listInbox().filter((i) => i.from === 'heartbeat' && i.created && new Date(i.created + 'T12:00:00').getTime() >= since - 86400_000);
  const lastDate = (i: { updates: string[] }) => new Date((i.updates[i.updates.length - 1] ?? '').slice(0, 10) + 'T12:00:00').getTime();
  const completed = listInbox().filter((i) => i.status === 'done' && i.for === 'koji' && i.updates.some((u) => /\(koji\)/.test(u)) && lastDate(i) >= since);
  const responded = created.filter((i) => i.updates.some((u) => /\(user\)/.test(u)));
  const cost = [...beats, ...gates].reduce((sum, r) => sum + (r.costUsd ?? 0), 0);
  return { days, gates: gates.length, beats: beats.length, created: created.length, completed: completed.length, responded: responded.length, costUsd: cost };
}
