import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { spawn as crossSpawn } from 'cross-spawn';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { KOJI_HOME, LOGS_DIR, STATE_DIR, ensureDir, readJson, writeJson } from './paths';
import { getControl, effortFor, type CycleJob } from './control';
import { canonicalModel, currentModels } from './models';
import { appendRun, lastRunEnded, monthSpendUsd, readRuns, type Job, type Run } from './runs';
import { lastCommitTime, headHash, commitSubject, commitPaths } from './git';
import { transcriptDirs } from './harnesses/claude';
import { saveUsage, refreshUsage, limitResetFor, overBudget } from './usage';
import { loadScanState, saveScanState, inboxHashes, scanCandidates, type ScanItem } from './scan';
import os from 'node:os';
import { named } from './identity';
import { expandSlash } from './skills';
import { EFFORT_REFUSED, effortUnsupported, rememberEffortUnsupported } from './effort-support';
import { splitSaid } from './say';
import { voiceNote } from './tts';
import { getChat, listChats, folderPreamble, mainPreamble, sessionIdFor, renewSessionId, clearPendingMove,appendMessage, archiveBytes, markSeen, sessionOf, priorTotal, setSessionTotal, withHandoff, forkSource, chatArchiveFile, readMessages, markLanded, foldPrompt, type ChatMeta } from './chats';
import { queuedTasks, recordAnswer, startTurn, endTurn, updatesOf, landBackground } from './task-threads';
import { browserCommand } from '../../open-url.mjs';
import { listInbox, createItem, deleteItem, markedForDelete, sweepRepeats, startRounds, sweepChatReports, stampChat, getItem, itemRunner, isMark } from './inbox';
import { replyInMark } from './marks';
import { listQueue, unqueue, enqueue } from './queue';
import { sendDueReminders, wakeLater, sendWakePush, dueScheduled, scheduledFor, scheduledStarted, retryScheduled } from './reminders';
import { cleanWorkpads } from './workpads';
import { progressFile, lastProgress, cleanProgress } from './progress';
import { autoUpdate } from './engineupdate';
import { postWhatsNew, NEWS_NOTE } from './whats-new';
import { watchLogin } from './authalert';
import { startTimers } from './timers';
import { onDoorNote, startDoor } from './door';
import { replyToResult } from './door-reply';
import { holdAwake } from './awake';
import { notify } from './push';
import { ADAPTERS, LIMIT_TEXT, unusable, spawnTarget, type HarnessId, type RunSpec, type Parsed } from './harnesses';
import { loadHeartbeat, saveHeartbeat, scheduleNext, chainNext, MAX_PARALLEL, readyItems, buildDigest, gatePrompt, beatPrompt, parseGate, waitsOnUser, parseNext, isQuiet, GATE_SYSTEM } from './heartbeat';

// The loop engine: runs one job at a time and a clock that starts cycles when they're due.
// It lives in a single Node process; state that matters is written to files.

const TICK_MS = 60 * 1000; // cheap: file and git checks only; models run only when something is due
const RETRY_AFTER_FAIL_MS = 2 * 3600 * 1000; // a failed/stopped run waits this long before the clock retries
const LIMIT_RETRY_AFTER_MS = 60_000; // a run stopped on a usage limit retries this long after the reset
const COMMIT_PREFIX: Record<CycleJob, string> = { dream: 'dream cycle', improve: 'improve' };

const NOTHING_TO_FOLD = 'Nothing to fold in.'; // run() answer for a fold-in whose answers another fold-in already took
const SIDE_NOTE = '[Koji: this is a side-by-side run. The main chat may still be working on its own request; leave that to it and only handle the message below. Your answer is posted into the main chat. If you change files, end with a line "Files changed:" listing them.]';

const PROMPTS: Record<Job, string> = {
  dream:
    'Run your dream cycle now, using the dream-cycle skill. This is an unattended run started by the Koji app: ' +
    'do not ask questions; if something needs the user, add an inbox item. Commit as the skill describes.',
  improve:
    'Run your improvement cycle now, using the improvement-cycle skill. This is an unattended run started by the ' +
    'Koji app: do not ask questions; if something needs the user, add an inbox item. Commit any change as the skill describes.',
  scan: '', // built per run from the items to look at (see scanPrompt)
  gate: '', // built per run from the app's digest (see heartbeat.ts)
  beat: '',
  chat: '', // the user's message
  check: 'Reply with exactly: OK',
};

function scanPrompt(items: ScanItem[]): string {
  const head = 'Run an inbox scan now, using the inbox-scan skill. This is an unattended run started by the Koji app: ' +
    'do not ask questions in the chat; questions go in the item. Tag your update lines (koji). ' +
    'Commit once at the end with a message starting "inbox scan:". ';
  if (!items.length) return head + 'No specific changes were flagged: briefly review open items assigned to you and any recent (user) updates.';
  return head + 'Look only at these items:\n' + items.map((i) => `- inbox/${i.slug}.md: ${i.reason}`).join('\n');
}

const short = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

/** Stop a process and everything it started. */
function killTree(pid: number, child?: ChildProcess) {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
  } else {
    try { process.kill(-pid, 'SIGTERM'); } catch { try { child?.kill('SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } } }
  }
}

export type Leftover = { id: string; pid: number; pids?: number[]; chatId: string | null; job: Run['job']; harness: string; started: string; note: string; follows?: boolean }; // follows: a follow-up is expected in its chat
const LEFTOVERS_FILE = path.join(STATE_DIR, 'leftovers.json');
const CHAT_MAX_MINUTES = 12 * 60; // runaway guard for a chat reply (`chatMaxMinutes` in state/control.json). Was 30, which cut off real work
const CHAT_QUIET_MINUTES = 120; // a chat reply with no output at all for this long is stuck (`chatQuietMinutes`). 2 h: the longest one background command may run
const GRACE_MS = Number(process.env.KOJI_GRACE_MS) || 60_000; // answered but still running: wait this long, then finish the reply (the env var is for tests)
const FOLLOW_UP_GAP_MS = 2 * 60_000; // replies' jobs that report in one chat this close together were watching the same thing: the first one speaks
const RESTART_HOLD_MS = 10 * 60_000; // a waiting restart holds new chat messages this long, then lets them run (see restartHolds)
const LEFTOVER_MAX_MS = 24 * 3600_000; // drop old entries on load so pid reuse never kills a stranger

function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Collect descendant PIDs of `rootPid` on Windows, so Stop can still kill orphans after the harness exits. */
function descendantPids(rootPid: number): number[] {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId),$($_.ParentProcessId)" }'],
      { encoding: 'utf8', windowsHide: true, timeout: 4000 },
    );
    const children = new Map<number, number[]>();
    for (const line of out.split(/\r?\n/)) {
      const [p, pp] = line.split(',').map(Number);
      if (!Number.isFinite(p) || !Number.isFinite(pp)) continue;
      if (!children.has(pp)) children.set(pp, []);
      children.get(pp)!.push(p);
    }
    const found: number[] = [];
    const queue = [rootPid];
    const seen = new Set<number>([rootPid]);
    while (queue.length) {
      const cur = queue.shift()!;
      for (const ch of children.get(cur) ?? []) {
        if (seen.has(ch)) continue;
        seen.add(ch);
        found.push(ch);
        queue.push(ch);
      }
    }
    return found;
  } catch { return []; }
}

function leftoverAlive(l: Leftover): boolean {
  if (l.pids?.length) return l.pids.some(pidAlive) || pidAlive(l.pid);
  return pidAlive(l.pid);
}

/** 45 -> "45-minute", 720 -> "12-hour". */
const spanWord = (min: number) => (min >= 60 && min % 60 === 0 ? `${min / 60}-hour` : `${min}-minute`);

export interface Current {
  run: Run;
  log: string[];
  child?: ChildProcess;
  stopReason?: Run['result'] | null;
  quiet?: boolean; // stopped because nothing came out for chatQuietMinutes
}

class Engine extends EventEmitter {
  /** Every job running now, by run id. Chats may overlap each other and one cycle (up to `maxChats` chats); cycles run one at a time. */
  active = new Map<string, Current>();
  private leftovers = new Map<string, Leftover>(); // processes that outlived their reply (see grace); Stop ends them
  private following = new Set<string>(); // leftovers whose output is still read, so their follow-up reaches the chat
  private held = new Map<string, (() => void)[]>(); // chat id -> follow-ups waiting for the reply in progress there
  private timer: NodeJS.Timeout | null = null;
  private pending = new Map<string, string>(); // path -> commit message, held while a job runs
  private scanItems: ScanItem[] = []; // items the running scan was given
  private scanDirty = new Set<string>(); // items the user changed while that scan ran
  private lastArchiveCheck = 0;
  private beatNexts: { nextHours: number | null; reason: string }[] = []; // NEXT notes from side-by-side beats that already finished
  draining = false; // the supervisor asked for a restart: finish the current job, start nothing new (chats may again after a while: restartHolds)
  private drainSince = 0;

  /** The job to show as "Now": the solo job if one runs, else the newest chat. */
  get current(): Current | null {
    const all = [...this.active.values()];
    return all.find((a) => a.run.job !== 'chat') ?? all[all.length - 1] ?? null;
  }

  /** A restart waits for every running reply, and one can take hours. So it holds new messages only for the first
   *  10 minutes; after that chats run as usual and the restart happens at the first moment nothing is running. */
  private restartHolds(job: Job): boolean {
    return this.draining && (job !== 'chat' || !this.active.size || Date.now() - this.drainSince < RESTART_HOLD_MS);
  }

  sendNext: string | null = null; // Send now: this chat's queued message starts before any other chat's (cleared once it starts)

  /** Tasks a run is on now: a beat's items, or a reply in the task's thread. */
  get tasksWorking(): Set<string> {
    const chats = listChats();
    return new Set([...this.active.values()].flatMap((a) => (a.run.job === 'beat' ? a.run.items ?? [] : a.run.job === 'chat' ? chats.find((c) => c.id === a.run.items?.[0])?.task ?? [] : [])));
  }

  /** Chat ids replying right now. */
  get chatsReplying(): string[] {
    return [...this.active.values()].filter((a) => a.run.job === 'chat').map((a) => a.run.items?.[0] ?? '');
  }

  /** The non-chat job running now (it holds the repo alone), if any. */
  get soloJob(): Run['job'] | null {
    return [...this.active.values()].find((a) => a.run.job !== 'chat')?.run.job ?? null;
  }

  /** Why `job` can't start right now, or null. A chat can start beside a running cycle or other chats (up to `maxChats`
   *  chats; commits are by path, see AGENTS.md). Every other job runs alone: it waits for the cycle and the chats. */
  blockedFor(job: Job, chatId?: string): string | null {
    if (this.restartHolds(job)) return named('Koji is restarting the app. Try again in a minute.');
    const all = [...this.active.values()];
    if (!all.length) return null;
    // Beats the gate fanned out run side by side (it only does that for independent work).
    if (job === 'beat' && all.every((a) => a.run.job === 'beat') && all.length < MAX_PARALLEL) return null;
    if (job !== 'chat') {
      const solo = this.soloJob;
      return solo ? named(`Busy: Koji is running the ${solo} job.`) : named(`Busy: Koji is replying in ${all.length} chat${all.length === 1 ? '' : 's'}.`);
    }
    if (chatId && this.chatsReplying.includes(chatId)) return 'This chat is still replying.';
    const task = chatId ? getChat(chatId)?.task : undefined;
    if (task && all.some((a) => a.run.job !== 'chat' && a.run.items?.includes(task))) return named('Koji is working on this task right now.'); // two runs on one task would do the work twice
    if (chatId && getChat(chatId)?.alongsideOf) return null; // side-by-side runs aren't capped by design; delete this line to cap them
    const max = getControl().maxChats;
    const replying = this.chatsReplying.filter((id) => !getChat(id)?.alongsideOf).length; // side runs don't take a slot either
    if (replying >= max) return named(`Busy: Koji is already replying in ${replying} chats (the limit is ${max}: maxChats in state/control.json).`);
    return null;
  }

  /** Start a chat turn now, or queue it if there's no room (or earlier messages are waiting). `error`: it can't run at all. */
  sendOrQueue(id: string, message: string): { queued?: true; error?: string } {
    if (this.blockedFor('chat', id) || listQueue().some((q) => q.chatId === id)) {
      enqueue(id, message);
      this.drainQueue(); // the oldest may be able to start right away
      this.emit('change');
      return { queued: true };
    }
    const error = this.run('chat', 'manual', { chatId: id, message });
    return error ? { error } : {};
  }

  /** An answer whose turn can't run: onto the task's file, where the next inbox scan takes it. */
  saveAnswer(slug: string, message: string) {
    const p = recordAnswer(slug, message);
    if (p) { this.commitOrQueue([p], `inbox: answer on ${slug} via app`); this.emit('change'); }
  }

  /** Start queued chat messages, oldest first, while there's room. A message that can't run for another
   *  reason (chat deleted, harness off, monthly cap) leaves the queue with an error line in its chat. */
  drainQueue() {
    if (this.restartHolds('chat')) return;
    const started = new Set<string>();
    const all = listQueue();
    if (this.sendNext && !all.some((q) => q.chatId === this.sendNext)) this.sendNext = null;
    // Send now: that chat's messages go first, so another chat's older message can't take the slot its Stop freed
    for (const q of this.sendNext ? [...all.filter((q) => q.chatId === this.sendNext), ...all.filter((q) => q.chatId !== this.sendNext)] : all) {
      if (q.notBefore && new Date(q.notBefore).getTime() > Date.now()) { started.add(q.chatId); continue; } // waiting for a reset time; later messages in this chat wait behind it
      if (started.has(q.chatId) || this.blockedFor('chat', q.chatId)) continue; // keep order within a chat
      unqueue(q.id);
      const err = this.run('chat', 'queue', { chatId: q.chatId, message: q.message, fold: q.fold });
      if (!err && q.chatId === this.sendNext) this.sendNext = null;
      const task = err && !q.fold ? getChat(q.chatId)?.task : undefined, item = task ? getItem(task) : null;
      if (task && item && !isMark(item)) this.saveAnswer(task, q.message);
      // The error keeps the message's text: it left the queue and never became a user line, so this is the only copy
      if (err && err !== NOTHING_TO_FOLD && getChat(q.chatId)) appendMessage(q.chatId, { time: new Date().toISOString(), role: 'error', text: `Your queued message couldn't run: ${err}${q.fold ? '' : `\n\nIt said:\n${q.message}`}` });
      started.add(q.chatId);
    }
  }

  /** A side run ended: post its answer (or a failure line) in the main chat, and queue one fold-in there.
   *  The queue drain at the end of the run's finish() starts it as soon as the main chat is free. */
  private landAlongside(side: ChatMeta, mainId: string, text: string | null, at: string) {
    markLanded(side.id);
    const asked = readMessages(side.id).filter((m) => m.role === 'user').at(-1)?.text.slice(0, 120) ?? '';
    appendMessage(mainId, text
      ? { time: at, role: 'assistant', text, alongside: side.id, asked, harness: side.harness, model: side.model } // no costUsd: the side chat already counted it
      : { time: at, role: 'error', text: `A side-by-side run didn't finish. Open its thread to see why.`, alongside: side.id, asked });
    if (text && !listQueue().some((q) => q.chatId === mainId && q.fold)) enqueue(mainId, '(fold-in)', undefined, true);
    this.emit('chat', { chatId: mainId, reload: true });
  }

  /** The run id of the reply in progress in this chat, if any. */
  runForChat(chatId: string): string | null {
    for (const [id, a] of this.active) if (a.run.job === 'chat' && a.run.items?.[0] === chatId) return id;
    return null;
  }

  /** Hourly: if the chat archive passed its size limit, file one inbox item with options (nothing is deleted). */
  private checkArchiveSize() {
    if (Date.now() - this.lastArchiveCheck < 3600_000) return;
    this.lastArchiveCheck = Date.now();
    const mb = archiveBytes() / 1048576, limit = getControl().archiveWarnMB;
    if (mb < limit || listInbox().some((i) => i.status === 'open' && i.extra?.about === 'chat-archive-size')) return;
    const body = [
      'The app keeps a copy of every chat in `archive/chats/<month>/`. It has grown past the limit (`archiveWarnMB` in `state/control.json`).',
      '',
      'Options, reply with one:',
      '1. **Compress** months older than 6 months (gzip, still readable).',
      '2. **Move** old months to another folder or drive.',
      '3. **Delete** months older than N months.',
      '4. **Raise the limit** and keep everything.',
      '',
      'Nothing is removed until you choose.',
    ].join('\n');
    const { path: p } = createItem(`Chat archive is ${mb.toFixed(0)} MB (limit ${limit} MB)`, 'user', body, {
      from: 'app', extra: { about: 'chat-archive-size' }, by: 'koji', note: "filed by the app's archive size watch.",
    });
    this.commitOrQueue([p], 'inbox: +1 for user (chat archive size) via app');
    this.emit('change');
  }

  /** The inbox API calls this so a mid-scan edit by the user still gets picked up next time. */
  markInboxChanged(slug: string) {
    if (this.current?.run.job === 'scan') this.scanDirty.add(slug);
  }

  /** Next free inbox check: every `everyMinutes`, doubling after each failed scan run (max 24 h). */
  scanDueAt(): Date {
    const st = loadScanState();
    const times = [st.lastCheck ? new Date(st.lastCheck) : null, lastRunEnded('scan')].filter(Boolean) as Date[];
    if (!times.length) return new Date(0);
    const base = Math.max(...times.map((t) => t.getTime()));
    const scans = readRuns().filter((r) => r.job === 'scan');
    let fails = 0;
    for (let i = scans.length - 1; i >= 0 && scans[i].result !== 'success'; i--) fails++;
    const every = Math.min(getControl().scan.everyMinutes * 2 ** fails, 24 * 60);
    return new Date(base + every * 60_000);
  }

  scanPending(): ScanItem[] {
    return scanCandidates(loadScanState().hashes, queuedTasks());
  }

  /** Commit app-made file changes now, or after the current job if one is running (never fight the agent for git). */
  commitOrQueue(paths: string[], message: string) {
    if (this.active.size) {
      for (const p of paths) this.pending.set(p, message);
      return;
    }
    commitPaths(paths, message);
  }

  /** Remove inbox items a cycle marked `delete: yes`. Done in code because the harness's safety check blocks a model's `git rm`. */
  sweepDeletes() {
    for (const i of markedForDelete()) {
      const p = deleteItem(i.slug);
      // The marker doesn't say who set it (a chat, a scan, or a cycle's own cleanup), so the message doesn't either.
      if (p) this.commitOrQueue([p], `inbox: -1 (${i.title.slice(0, 60)}), marked delete`);
    }
  }

  private flushPending() {
    if (!this.pending.size) return;
    const msgs = [...new Set(this.pending.values())];
    const ok = commitPaths([...this.pending.keys()], msgs.length === 1 ? msgs[0] : named(`inbox: ${msgs.length} changes made in the app while Koji was busy`));
    if (ok) this.pending.clear();
  }

  start() {
    if (this.timer) return;
    this.loadLeftovers();
    cleanProgress();
    this.sweepDeletes(); // items marked while the app was down
    try { postWhatsNew(); } catch (e) { console.error('[whats-new]', (e as Error).message); } // free; a copy that just updated says what changed
    setTimeout(() => this.tick(), 30_000); // catch up shortly after boot
    this.timer = setInterval(() => this.tick(), TICK_MS);
    onDoorNote((job) => { // a Grok Bot result shows in an open chat, then Koji's short reply under it
      const chatId = job.chat!, reload = () => this.emit('chat', { chatId, reload: true });
      reload();
      replyToResult(job).then((said) => { if (said) reload(); }).catch(() => {});
    });
    startDoor(); // Grok Bot's way in, only if its switch is on (door.ts)
    startTimers(); // script timers: their own plain clock, no model calls (see timers.ts)
  }

  private loadLeftovers() {
    const saved = readJson<Leftover[]>(LEFTOVERS_FILE, []);
    const cutoff = Date.now() - LEFTOVER_MAX_MS;
    let changed = false;
    for (const l of saved) {
      // A restart closed the pipe its follow-up would have come through: say so in the chat, once.
      if (l.follows && l.chatId) {
        appendMessage(l.chatId, { time: new Date().toISOString(), role: 'note', text: named(`Koji restarted while a background job was still running (${l.note}), so its follow-up won't show up here. Ask how it went.`) });
        delete l.follows;
        changed = true;
      }
      if (new Date(l.started).getTime() >= cutoff && leftoverAlive(l)) this.leftovers.set(l.id, l);
      else changed = true;
    }
    if (changed) this.saveLeftovers();
  }

  private saveLeftovers() { writeJson(LEFTOVERS_FILE, [...this.leftovers.values()]); }
  private addLeftover(l: Leftover) { this.leftovers.set(l.id, l); this.saveLeftovers(); this.emit('leftovers'); }
  private dropLeftover(id: string) { if (this.leftovers.delete(id)) { this.saveLeftovers(); this.emit('leftovers'); } }
  private sweepLeftovers() {
    let changed = false;
    for (const [id, l] of this.leftovers) if (!leftoverAlive(l)) { this.leftovers.delete(id); changed = true; }
    if (changed) { this.saveLeftovers(); this.emit('leftovers'); }
  }
  /** Background jobs still running, with the newest line of the chat's progress log when the job writes one. */
  get leftoverJobs(): (Leftover & { progress?: string })[] {
    return [...this.leftovers.values()].map((l) => {
      const progress = l.chatId && lastProgress(l.chatId, l.started);
      return progress ? { ...l, progress } : l;
    });
  }
  stopLeftover(id: string): boolean {
    const l = this.leftovers.get(id);
    if (!l) return false;
    this.following.delete(id); // stopped: nothing more from it goes in the chat
    if (l.pids?.length) for (const p of l.pids) if (pidAlive(p)) killTree(p);
    if (pidAlive(l.pid)) killTree(l.pid);
    this.dropLeftover(id);
    return true;
  }

  /** A finished reply's background job ended and the harness wrote about it: put that in the chat. */
  private postFollowUp(run: Run, chatId: string, done: NonNullable<Parsed['done']>, costUsd: number | null) {
    const chat = getChat(chatId);
    if (!chat) return;
    const now = Date.now(), at = new Date(now).toISOString();
    const repeat = readMessages(chatId).some((m) => m.followUp && m.followUp !== run.id && now - Date.parse(m.time) < FOLLOW_UP_GAP_MS); // the same job may speak twice
    // Its own line in the spend log, shown or not: the money was spent either way.
    appendRun({ ...run, id: `${run.id}-late`, started: at, ended: at, result: done.ok ? 'success' : 'error', costUsd, commit: null,
      summary: repeat ? `follow-up not shown, one was just posted: ${chat.title}` : `follow-up: ${chat.title}` });
    if (repeat) return;
    const spoken = done.ok && (chat.voice || done.text.trimStart().startsWith('<say')) ? splitSaid(done.text) : null;
    const text = spoken?.said.length ? spoken.text : done.text;
    appendMessage(chatId, done.ok
      ? { time: at, role: 'assistant', text, followUp: run.id, harness: run.harness as HarnessId, model: run.model, effort: run.effort, costUsd, ...(done.ctx ? { ctx: done.ctx } : {}), ...(spoken?.said.length ? { said: spoken.said } : {}) }
      : { time: at, role: 'error', text: `A background job ended, but its follow-up failed. ${short(done.text, 200)}`.trim() });
    this.emit('chat', { chatId, reload: true });
    this.emit('change');
    if (!isQuiet(getControl().heartbeat)) void notify(chat.title, short(text.replace(/[*`#]/g, ''), 160), `/chat?id=${chatId}`).catch(() => {});
  }

  /** When a cycle last *succeeded*: newest of its last commit and its last successful run. */
  lastDone(job: CycleJob): Date | null {
    const times = [lastCommitTime(COMMIT_PREFIX[job]), lastRunEnded(job, true)].filter(Boolean) as Date[];
    return times.length ? new Date(Math.max(...times.map((t) => t.getTime()))) : null;
  }

  /**
   * Due after `everyHours` since the last success; a newer failed/stopped run pushes it back 2 h.
   * A run that stopped on a usage limit (with a reset time) re-runs once, a minute after that reset.
   * If that retry hits the same reset again, it falls back to the 2 h wait (one retry per reset).
   */
  dueAt(job: CycleJob): Date {
    const last = this.lastDone(job);
    let due = last ? last.getTime() + getControl()[job].everyHours * 3600_000 : 0;
    const attempt = lastRunEnded(job);
    if (attempt && (!last || attempt > last)) {
      const runs = readRuns().filter((r) => r.job === job);
      const [tail, before] = [runs[runs.length - 1], runs[runs.length - 2]];
      const reset = tail?.result === 'limited' && tail.limitResetAt ? new Date(tail.limitResetAt).getTime() : NaN;
      const retried = before?.result === 'limited' && before.limitResetAt === tail?.limitResetAt;
      due = Number.isFinite(reset) && !retried ? reset + LIMIT_RETRY_AFTER_MS : Math.max(due, attempt.getTime() + RETRY_AFTER_FAIL_MS);
    }
    return new Date(due);
  }

  /** One tick: if not paused or busy and under the monthly cap, run what's due: inbox scan first, then dream, then improve. */
  tick() {
    const c = getControl();
    this.checkArchiveSize(); // free; runs even when paused
    try {
      // Free file edits: a repeat closed by hand rolls on, a new round goes back to its owner, parked items come back.
      const rolled = [...sweepRepeats(), ...startRounds()];
      if (rolled.length) this.commitOrQueue(rolled, `inbox: next round set (${rolled.length})`);
      const woken = wakeLater();
      if (woken.length) this.commitOrQueue(woken, `inbox: Later items came back or got a return date (${woken.length})`);
      if (rolled.length || woken.length) this.emit('change');
    } catch { /* retried next tick */ }
    try {
      const r = sweepChatReports(); // free; a finished item posts its result into the chat that made it. Off switch: remove this call
      if (r.paths.length) {
        this.commitOrQueue(r.paths, `inbox: result posted to chat (${r.paths.length})`);
        this.emit('change');
      }
    } catch { /* retried next tick */ }
    sendDueReminders().catch(() => {}); // free; push for inbox items whose remind: time has passed
    sendWakePush().catch(() => {}); // free; one push for the items that came back from Later
    this.sweepLeftovers(); // drop leftover jobs that finished on their own (or after a restart)
    try { cleanWorkpads(); } catch { /* free; clears finished or stale workpads in work/ */ }
    if (!this.active.size && !this.draining) autoUpdate().catch(() => {}); // free; a copy checks for engine updates hourly and applies them (lib/engineupdate.ts). Off switch: the Engine card
    this.drainQueue(); // your waiting messages go before cycles (and run even when paused, like any chat)
    if (c.paused || this.active.size || this.draining) return; // cycles wait until no chat is replying
    if (c.monthlyCapUsd != null && monthSpendUsd() >= c.monthlyCapUsd) return;
    // Scheduled tasks for Koji go first: the user picked the time. One per tick; a task that can't start (its harness
    // is off) doesn't hold up the rest.
    for (const i of dueScheduled()) {
      const repeat = i.extra?.repeat;
      const time = scheduledFor(i); // the missed time when this is a retry after a plan limit
      const err = this.run('beat', 'clock', {
        slug: i.slug,
        scheduled: time, // the user picked the time, so the usage line doesn't hold it
        intent: named(`inbox/${i.slug}.md ("${i.title}") was scheduled for ${time.replace('T', ' ')}: do it now, as far as it can go in one beat` +
          (repeat ? `. It repeats every ${repeat}: do this run, add an update with the result, and leave it open (the app moves the time forward)` : '')),
      });
      if (err) continue;
      const path = scheduledStarted(i);
      if (path) this.commitOrQueue([path], `inbox: ${i.slug} started on schedule, next run set`);
      this.emit('change');
      return;
    }
    if (this.scanDueAt().getTime() <= Date.now()) {
      const items = this.scanPending(); // free: file hashes only
      saveScanState({ ...loadScanState(), lastCheck: new Date().toISOString() });
      if (items.length) {
        this.run('scan', 'clock', { items });
        return;
      }
      this.emit('change');
    }
    for (const job of ['dream', 'improve'] as CycleJob[]) {
      if (this.dueAt(job).getTime() <= Date.now()) {
        this.run(job, 'clock');
        return;
      }
    }
    // Heartbeat: when Koji's chosen time arrives (missed beats collapse into one), ready items start right away,
    // side by side; only when nothing is ready does the gate decide. Off switch: the heartbeat toggle.
    const next = loadHeartbeat().nextAt;
    if (c.heartbeat.enabled && (!next || new Date(next).getTime() <= Date.now())) {
      const ready = readyItems(queuedTasks());
      const intents = ready.map((i) => named(`inbox/${i.slug}.md ("${i.title}") is ready: take its next step, as far as it can go in one beat`));
      for (const [n, i] of ready.entries()) this.run('beat', 'clock', { slug: i.slug, intent: intents[n], siblings: intents.filter((_, k) => k !== n) });
      if (!ready.length) this.run('gate', 'clock');
      this.emit('change');
    }
  }

  /** Start a job. Returns an error message if it can't start. */
  run(job: Job, trigger: Run['trigger'], opts: { items?: ScanItem[]; intent?: string; siblings?: string[]; chatId?: string; message?: string; shown?: string; fold?: boolean; harness?: HarnessId; slug?: string; scheduled?: string } = {}): string | null {
    const blocked = this.blockedFor(job, opts.chatId);
    if (blocked) return blocked;
    // Chat: the harness, model, and effort come from the conversation itself.
    const chat = job === 'chat' ? getChat(opts.chatId ?? '') : null;
    if (job === 'chat' && !chat) return 'That chat is not available.';
    // Side answers the model hasn't been given yet: a fold-in turn is made of them; any other turn here carries them in front of the message.
    // Built now so late ones come along. Only a successful reply marks them given (foldedUpTo), so a failed turn leaves them for the next one.
    const fold = job === 'chat' && !chat!.alongsideOf ? foldPrompt(chat!.id, !opts.fold) : null;
    if (opts.fold) {
      if (!fold) return NOTHING_TO_FOLD; // e.g. an earlier turn already took them
      opts = { ...opts, message: fold.prompt, shown: fold.label };
    }
    const carried = !opts.fold && fold ? fold.prompt : '';
    if (job === 'chat' && !opts.message?.trim()) return 'Empty message.';
    const c = getControl();
    if (job !== 'check' && c.monthlyCapUsd != null && monthSpendUsd() >= c.monthlyCapUsd) return 'Monthly cap reached.';

    // A beat on one inbox item ("Run now", or the gate naming inbox/<slug>.md) uses that item's harness/model/effort if set.
    const beatSlug = job === 'beat' ? opts.slug ?? opts.intent?.match(/inbox\/([a-z0-9-]+)\.md/)?.[1] : undefined;
    const beatItem = beatSlug ? getItem(beatSlug) : null;
    if (beatItem && queuedTasks().has(beatItem.slug)) return 'A message is waiting in this task’s thread; that reply comes first.';
    const s0 =
      job === 'check'
        ? { harness: opts.harness ?? 'claude', model: ADAPTERS[opts.harness ?? 'claude']?.models.includes(currentModels().haiku) ? currentModels().haiku : ADAPTERS[opts.harness ?? 'claude']?.models[0] ?? '', effort: 'high', maxUsd: 0.1, maxMinutes: 2 }
        : job === 'scan' ? c.scan
        : job === 'gate' ? { harness: c.heartbeat.harness, model: c.heartbeat.gateModel, effort: c.heartbeat.gateEffort, maxUsd: 0.1, maxMinutes: 3 }
        : job === 'beat' ? c.heartbeat
        : job === 'chat' ? { harness: chat!.harness, model: chat!.model, effort: chat!.effort as any, maxUsd: null, maxMinutes: getControl().chatMaxMinutes ?? CHAT_MAX_MINUTES }
        : c[job];
    const s1 = beatItem ? { ...s0, ...itemRunner(beatItem, s0) } : s0;
    const s = { ...s1, model: canonicalModel(s1.model) }; // a saved older version of a family runs as its current one
    // Every job runs on its chosen harness, if that harness is switched on and installed (the check may test one that's off).
    const harness = s.harness as HarnessId;
    const why = unusable(harness, job === 'check' ? { ...c.harnesses, [harness]: true } : c.harnesses);
    if (why) return why;
    // Background work leaves the top of each plan window for the user's own chats. Run now and scheduled tasks still run.
    if (job !== 'chat' && job !== 'check' && trigger === 'clock' && !opts.scheduled) {
      const base = c.usageCeilingPct ?? 90;
      const b = c.usageBoost && new Date(c.usageBoost.until).getTime() > Date.now() ? c.usageBoost : null;
      const over = overBudget(harness, b?.pct ?? base, b?.skipWeek ? Infinity : base);
      if (over) return named(`Waiting: ${over}. Background work leaves the rest for you.`);
    }
    const adapter = ADAPTERS[harness];
    if (!adapter.models.includes(s.model)) return `${adapter.label} can't run ${s.model}. Pick one of its models in Settings.`;
    // A model this harness already refused an effort for runs without one (see effort-support.ts).
    let effort = effortUnsupported(harness, s.model) ? null : effortFor(s.model, s.effort);
    const intent = opts.intent ?? 'the user asked for a heartbeat now';
    const prompt =
      job === 'scan' ? scanPrompt(opts.items ?? [])
      : job === 'gate' ? gatePrompt(buildDigest())
      : job === 'beat' ? beatPrompt(intent, buildDigest(), isQuiet(c.heartbeat), opts.siblings)
      : PROMPTS[job];
    const seenBefore = chat ? sessionOf(chat, s.harness as HarnessId) : null; // null: this harness hasn't run the chat yet
    const handoff = chat ? withHandoff(chat, s.harness as HarnessId, [carried, expandSlash(opts.message!, chat.folder)].filter(Boolean).join('\n\n'), adapter.caps.fork) : null; // what this harness missed, before the new message
    // A workspace-folder chat runs inside that folder; Koji's own folder is added so its identity and memory stay reachable.
    const folder = chat?.folder ?? null;
    if (folder && !fs.existsSync(folder)) return `This chat's folder is gone: ${folder}. Start a new chat.`;
    // A normal chat with a mark on it (put away, a reminder, Koji's question): writing in it clears one that has done its job.
    const marked = !!chat?.task && isMark(getItem(chat.task) ?? ({} as any)), mark = marked && !opts.fold ? replyInMark(chat!.task!) : null;
    // A task's thread: tell the model about the task, and put what the user said on its file first, so a failed turn can't lose it.
    // Last step before the run: nothing after this can refuse it.
    const task = chat?.task && !marked ? startTurn(chat.task, opts.fold ? null : opts.message!, seenBefore?.task ?? null, folder ? path.join(KOJI_HOME, 'inbox', `${chat.task}.md`) : `inbox/${chat.task}.md`) : null;
    // Background jobs of earlier replies (see grace). One still running: this turn shouldn't watch it too. One that already
    // spoke: this turn's session may not have that message, so it's handed over.
    const running = chat && s.harness === 'claude' ? [...this.leftovers.values()].filter((l) => l.chatId === chat.id && l.follows && this.following.has(l.id)) : [];
    const jobNote = running.length ? named(`[Koji: a job you started in an earlier reply is still running in the background (${running.map((l) => l.note).join('; ')}). Koji posts its follow-up in this chat when it ends, so don't start another watcher or wait on it. You may be told it was stopped; it wasn't. Check on it if the user asks.]`) : '';
    const posted = chat && seenBefore ? readMessages(chat.id).slice(seenBefore.upTo).filter((m) => m.followUp && m.harness === s.harness) : [];
    const postedNote = posted.length ? named(`[Koji: since your last reply here, a background job ended and you posted this follow-up in the chat; the user can see it:\n\n${posted.map((m) => m.text.slice(0, 1500)).join('\n\n')}]`) : '';
    const spec: RunSpec = {
      // A new session gets the folder's preamble (folder chats) and the project brief pointer (main threads) before the message
      prompt: chat ? [!seenBefore && folder ? folderPreamble(folder) : '', !seenBefore && chat.main && chat.project ? mainPreamble(chat.project) : '', !seenBefore && chat.alongsideOf ? SIDE_NOTE : '', !seenBefore && chat.feed === 'whats-new' ? named(NEWS_NOTE) : '', task ? named(task.turn.note) : '', postedNote, jobNote, mark?.note ? named(mark.note) : '', chat.voice && !opts.fold ? named(voiceNote()) : '', handoff!.prompt].filter(Boolean).join('\n\n') : named(prompt), // prompts and digests say "Koji"
      model: s.model,
      effort,
      maxUsd: s.maxUsd,
      tools: job === 'check' || job === 'gate' ? 'none' : job === 'dream' || job === 'improve' ? 'cycle' : 'scan',
      systemPrompt: job === 'gate' ? named(GATE_SYSTEM) : undefined,
      addDirs: job === 'dream' ? transcriptDirs() : [...(folder ? [KOJI_HOME] : []), ...(chat?.dirs ?? []).filter((d) => fs.existsSync(d))],
      cwd: folder ?? undefined,
      session: chat ? { id: seenBefore?.id ?? sessionIdFor(chat), first: !seenBefore, ...(!seenBefore && adapter.caps.fork ? { forkFrom: forkSource(chat, harness) } : {}) } : undefined,
    };
    const { cmd, args } = spawnTarget(adapter.cmd, adapter.command(spec));
    adapter.before?.(spec);

    const started = new Date();
    let id = started.toISOString().replace(/[:.]/g, '-');
    while (this.active.has(id)) id += 'x'; // two chats sent in the same millisecond
    ensureDir(LOGS_DIR);
    const logFile = path.join(LOGS_DIR, `${id}-${job}.jsonl`);
    const out = fs.createWriteStream(logFile);
    const before = headHash();
    const run: Run = { id, job, trigger, harness: s.harness, model: s.model, effort, started: started.toISOString(), logFile: path.relative(KOJI_HOME, logFile) };
    const cur: Current = { run, log: [], stopReason: null };
    this.active.set(id, cur);
    if (task) run.task = task.turn.slug;
    if (task?.path) this.commitOrQueue([task.path], `inbox: answer on ${task.turn.slug} via app`); // held until the run ends
    if (mark?.path) this.commitOrQueue([mark.path], `inbox: ${chat!.task} answered in its chat via app`);
    // A command's note (app/open-url.mjs) is written to the chat file by another process. Watch the file while this
    // run lasts, so the page reloads when the note lands (a login link can't wait for the reply to end).
    let noteWatch: ReturnType<typeof fs.watch> | null = null;
    let noteTimer: ReturnType<typeof setTimeout> | undefined;
    if (chat) {
      const file = chatArchiveFile(chat.id);
      try {
        if (file) noteWatch = fs.watch(file, () => {
          clearTimeout(noteTimer);
          noteTimer = setTimeout(() => this.emit('chat', { chatId: chat.id, reload: true }), 150);
        });
      } catch { /* no file yet, or the platform can't watch it: the page still reloads at the end */ }
    }
    holdAwake(true);
    this.scanItems = job === 'scan' ? opts.items ?? [] : [];
    this.scanDirty.clear();
    if (job === 'scan') {
      run.items = this.scanItems.map((i) => i.slug);
      saveScanState({ ...loadScanState(), lastCheck: started.toISOString() }); // a run looks at the inbox too
    }
    let done: { ok: boolean; costUsd: number | null; summary: string; text: string; sessionId?: string; ctx?: number } | null = null;
    // The gate runs outside the repo so none of Koji's files load: a few hundred tokens instead of ~37k.
    const cwd = job === 'gate' ? path.join(os.tmpdir(), 'koji-gate') : folder ?? KOJI_HOME;
    if (job === 'gate') ensureDir(cwd);
    if (job === 'beat') run.summary = `intent: ${intent}`;
    if (beatItem) run.items = [beatItem.slug];
    const taskBefore = job === 'beat' || job === 'scan' ? updatesOf(run.items ?? []) : null; // its new updates land in the tasks' threads
    let inboxBefore: Set<string> | null = null;
    if (chat) {
      if (handoff!.sent) {
        const from = seenBefore ? 'what it missed' : `the last ${handoff!.sent} of ${handoff!.total} messages`;
        appendMessage(chat.id, { time: started.toISOString(), role: 'note', text: `Continuing on ${adapter.label}. It was given ${from}, not the old tool state.` });
      }
      appendMessage(chat.id, { time: started.toISOString(), role: 'user', text: (opts.shown ?? opts.message!).trim(), ...(opts.fold ? { fold: true } : {}) });
      run.items = [chat.id];
      if (this.active.size === 1) inboxBefore = new Set(listInbox().map((i) => i.slug)); // alone, so any new item is this chat's
    }
    let base: number | null = null; // the session's running cost before this reply, if the harness said it
    let hitLimit: { resetsAt: string | null } | null = null; // set when the harness reports it is out of usage
    const adapterState: Record<string, any> = { chat: !!chat }; // per-run memory for the adapter (e.g. Copilot's last message)
    const parse = (raw: string) => adapter.parse(raw, adapterState);

    const addLine = (line: string) => {
      const stamped = `${new Date().toLocaleTimeString()}  ${line}`;
      cur.log.push(stamped);
      if (cur.log.length > 300) cur.log.shift();
      this.emit('log', stamped);
    };

    const steps: string[] = []; let stepCount = 0; // a chat reply keeps its last 40 steps, folded under the answer
    let bg: string[] = []; // background tasks the harness last said are running
    let runningUsd: number | null = null; // the harness's running cost after the last thing it said
    let lastStderr = ''; // the reason to show when a run fails without ever reporting a result
    // One launch per attempt. A harness that refuses --effort for a model gets one more try without it.
    let retried = false;
    let effortRefused = false;
    let denyRetries = 0;
    const launch = (command: string, argv: string[]) => {
    let buf = '';
    // A harness can send its answer and then not exit, because a background job it started (whisper, a
    // download) still holds its output pipe. Wait a minute after the answer, then finish the reply anyway
    // and leave that job running. Seen 12-16: a 44 s reply was logged as a 30-min timeout.
    let grace: ReturnType<typeof setTimeout> | undefined;
    const browserCmd = chat && getControl().openUrlsInChat !== false
      ? browserCommand(process.execPath, path.join(KOJI_HOME, 'app', 'open-url.mjs'))
      : null;
    const child = crossSpawn(command, argv, {
      cwd,
      env: {
        ...process.env,
        KOJI_JOB: job,
        KOJI_MODEL: s.model ?? '',
        ...(chat ? { KOJI_CHAT: chat.id, KOJI_PROGRESS: progressFile(chat.id) } : {}),
        ...(browserCmd ? { BROWSER: browserCmd } : {}),
      }, // KOJI_JOB: app/up.mjs knows it's inside a job (don't wait on our own restart). KOJI_CHAT: app/new-chat.mjs starts from this chat. KOJI_PROGRESS: where a background job writes how far it is (progress.ts). KOJI_MODEL + KOJI_JOB: app/ask.mjs logs who delegated. BROWSER: app/open-url.mjs posts links to the chat.
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      detached: process.platform !== 'win32', // own process group, so Stop can end the whole tree
    });
    cur.child = child;
    child.on('exit', () => {
      const l = this.leftovers.get(run.id);
      if (l && !leftoverAlive(l)) this.dropLeftover(run.id);
    });
    child.stdout!.on('data', (chunk: Buffer) => {
      if (finished && !this.following.has(run.id)) return; // finished early (see grace), and nothing more is wanted
      if (!finished) heard();
      out.write(chunk);
      buf += chunk.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const raw = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const p: any = parse(raw);
        if (p.bg) bg = p.bg;
        if (finished) { // the reply is over: all that's left to hear is the follow-up, when the job ends
          if (p.usage) saveUsage(harness, p.usage);
          if (p.done && chat) followUp(p.done);
          continue;
        }
        if (p.delta && chat) this.emit('chat', { chatId: chat.id, delta: p.delta });
        if (p.line) {
          addLine(p.line);
          if (chat) { this.emit('chat', { chatId: chat.id, line: p.line }); steps.push(p.line.slice(0, 160)); if (steps.length > 40) steps.shift(); stepCount++; }
        }
        if (p.base != null && !done) base = p.base;
        if (p.done) {
          // A job that ends before Claude exits wakes it for one more answer. In a chat, keep the earlier one too: it was
          // streamed to the user, and saving only the last one dropped it (22 replies up to 12-27).
          const earlier = chat && harness === 'claude' && done?.ok && p.done.ok ? done.text.trim() : '';
          done = { summary: short(p.done.text, 300), ...p.done, ...(earlier ? { text: [earlier, p.done.text.trim()].filter(Boolean).join('\n\n') } : {}) };
        }
        if (p.done && !grace) grace = setTimeout(() => {
          addLine(`${adapter.label} sent its answer but did not exit within a minute (a background job is likely holding it open); finishing the reply and leaving that job running.`);
          if (child.pid) {
            const pids = descendantPids(child.pid);
            // Claude wakes up when its background task ends and writes about it, so keep reading a chat's. The other harnesses don't.
            const listen = !!chat && harness === 'claude' && getControl().lateAnswers !== false;
            if (listen) this.following.add(run.id);
            this.addLeftover({ id: run.id, pid: child.pid, ...(pids.length ? { pids } : {}), chatId: chat?.id ?? null, job, harness, started: run.started, note: bg.join('; ') || (steps.at(-1) ?? 'background job'), ...(listen && bg.length ? { follows: true } : {}) });
          }
          onEnd(0);
        }, GRACE_MS);
        if (p.usage) saveUsage(harness, p.usage);
        if (p.limit) hitLimit = p.limit;
      }
    });
    child.stderr!.on('data', (chunk: Buffer) => {
      const t = chunk.toString('utf8').trim();
      if (t && adapter.quietStderr?.test(t)) return;
      if (t) { addLine(`stderr: ${t.slice(0, 300)}`); lastStderr = t.split(/\r?\n/).find((l) => /error/i.test(l)) ?? t; }
      if (t && EFFORT_REFUSED.test(t)) effortRefused = true;
      if (t && LIMIT_TEXT.test(t)) hitLimit ??= { resetsAt: null };
    });
    const followUp = (d: NonNullable<Parsed['done']>) => {
      if (d.ok && !d.text.trim()) return;
      // The same running total as the reply's (see finish): this one costs what was added since.
      const cost = runningUsd != null && typeof d.costUsd === 'number' && d.costUsd >= runningUsd ? d.costUsd - runningUsd : null;
      if (typeof d.costUsd === 'number') { runningUsd = d.costUsd; setSessionTotal(chat!.id, harness, d.costUsd); }
      const l = this.leftovers.get(run.id);
      if (l?.follows && !bg.length) { delete l.follows; this.saveLeftovers(); }
      const post = () => this.postFollowUp(run, chat!.id, d, cost);
      // A reply in progress in this chat goes first, so the follow-up lands under it
      if (this.chatsReplying.includes(chat!.id)) this.held.set(chat!.id, [...(this.held.get(chat!.id) ?? []), post]);
      else post();
    };
    child.on('close', () => { if (this.following.delete(run.id) && !out.writableEnded) out.end(); });
    let finished = false;
    const onEnd = (codeOrErr: number | Error | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(grace);
      if (effortRefused && effort && !retried && !cur.stopReason && !done) {
        retried = true;
        effortRefused = false;
        rememberEffortUnsupported(harness, s.model);
        addLine(`${s.model} does not support a reasoning effort on ${adapter.label}; trying again without one.`);
        effort = null;
        run.effort = null;
        const again = spawnTarget(adapter.cmd, adapter.command({ ...spec, effort: null }));
        launch(again.cmd, again.args);
        return;
      }
      // The harness ended its turn on a denied tool (Antigravity does): resume the same session with a nudge, twice at most.
      const d = done as Parsed['done'] | null;
      if (d?.retry && d.sessionId && denyRetries < 2 && !cur.stopReason) {
        denyRetries++;
        addLine(`${adapter.label} ended its turn on a denied tool; resuming it (${denyRetries}/2).`);
        done = null;
        const again = spawnTarget(adapter.cmd, adapter.command({ ...spec, effort, prompt: d.retry, systemPrompt: undefined, session: { id: d.sessionId, first: false } }));
        launch(again.cmd, again.args);
        return;
      }
      if (!this.following.has(run.id)) out.end(); // else its log stays open for the follow-up
      finish(codeOrErr);
    };
    child.on('error', onEnd);
    child.on('close', onEnd);
    };

    const limit = s.maxMinutes != null ? setTimeout(() => this.stop('timeout', id), s.maxMinutes * 60_000) : undefined;

    // A chat reply that has gone silent is stuck, and would hold its chat, a slot and background work until the long limit.
    const quietMinutes = chat ? c.chatQuietMinutes ?? CHAT_QUIET_MINUTES : null;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      if (quietMinutes == null) return;
      clearTimeout(quiet);
      quiet = setTimeout(() => { cur.quiet = true; this.stop('timeout', id); }, quietMinutes * 60_000);
    };
    heard();

    const finish = (codeOrErr: number | Error | null) => {
      clearTimeout(limit);
      clearTimeout(quiet);
      noteWatch?.close(); // the reply append below is the last write this run needs to show; the page reloads on 'change'
      clearTimeout(noteTimer);
      if (codeOrErr instanceof Error) addLine(`could not start ${adapter.cmd}: ${codeOrErr.message}`);
      const after = headHash();
      run.ended = new Date().toISOString();
      run.result = cur.stopReason ?? (done?.ok ? 'success' : 'error');
      // A usage-limit stop is its own result (not a plain failure), with the reset time when we can find it.
      if (run.result === 'error' && (hitLimit || (done && LIMIT_TEXT.test(done.text)))) {
        run.result = 'limited';
        run.limitResetAt = hitLimit?.resetsAt ?? limitResetFor(harness);
      }
      void watchLogin(harness, run.result, done?.text || lastStderr, isQuiet(c.heartbeat)).catch(() => {}); // one phone push if the login stopped working
      // Claude reports a resumed session's running total, not this reply's cost (seen via t3code #44311): charge the difference.
      let total: number | undefined;
      if (chat && harness === 'claude' && done && typeof done.costUsd === 'number') {
        total = runningUsd = done.costUsd;
        const prior = base ?? priorTotal(chat, harness); // its own number wins: a session cut off mid-job resumes from an older total than ours
        if (prior > 0 && total >= prior) done.costUsd = total - prior;
      }
      run.costUsd = done?.costUsd ?? null;
      // With chats in parallel, a newer HEAD may be another chat's commit; good enough for the run list.
      run.commit = after && after !== before ? after : null;
      run.summary = run.commit ? commitSubject(run.commit) : done?.summary ?? '';
      if (chat) {
        const ok = run.result === 'success' && done;
        // Voice mode: keep what was said on the reply, and the text without its tags
        const spoken = ok && (chat.voice || done!.text.trimStart().startsWith('<say')) ? splitSaid(done!.text) : null;
        if (spoken?.said.length) done!.text = spoken.text;
        appendMessage(chat.id, ok
          ? { time: run.ended, role: 'assistant', text: done!.text, harness: chat.harness, model: chat.model, effort, costUsd: done!.costUsd, ...(done!.ctx ? { ctx: done!.ctx } : {}), ...(stepCount ? { steps, stepCount } : {}), ...(spoken?.said.length ? { said: spoken.said } : {}), ...(fold ? { foldedUpTo: fold.upTo } : {}) }
          : { time: run.ended, role: 'error', text: run.result === 'stopped' ? 'Stopped.' : run.result === 'timeout' ? `${cur.quiet ? `This reply went silent for ${quietMinutes} minutes, so it was stopped as stuck.` : `This reply hit the ${spanWord(s.maxMinutes!)} limit and stopped.`} Work already saved is kept. Say "continue" to pick it up.` : run.result === 'limited' ? `${adapter.label} hit its usage limit${run.limitResetAt ? `; it resets ${new Date(run.limitResetAt).toLocaleString()}` : ''}.` : `The ${adapter.label} run failed. ${done?.text ?? (lastStderr ? short(lastStderr, 200) : 'See the log on the Status page.')}`.trim(),
              ...(run.result === 'limited' ? { limited: true, limitResetAt: run.limitResetAt ?? null } : {}) });
        // A task's thread: leave the file saying where things stand, so nothing repeats this answer and nothing loses it.
        const landed = task ? endTurn(task.turn, run.result, ok ? done!.text : '', chat.id, listQueue().some((q) => q.chatId === chat.id && !q.fold)) : null;
        if (landed?.path) this.commitOrQueue([landed.path], `inbox: ${task!.turn.slug} answered in its thread via app`);
        if (landed?.left) run.left = landed.left;
        // Koji flagged this chat during the reply (new-chat.mjs --needs), or took that back: the script writes the file, this commits it.
        const flagged = getChat(chat.id)?.task;
        if (flagged && isMark(getItem(flagged) ?? ({} as any))) this.commitOrQueue([`inbox/${flagged}.md`], `inbox: +1 for user (${flagged}), asked in a chat`);
        // A side-by-side run's first answer also lands in the main chat (null chat: Undo deleted it, so nothing lands).
        const sideNow = getChat(chat.id);
        if (sideNow?.alongsideOf && !sideNow.landed && getChat(sideNow.alongsideOf)) {
          if (run.result === 'stopped') markLanded(sideNow.id); // stopped from main: nothing lands, and later turns in the side chat stay there
          else this.landAlongside(sideNow, sideNow.alongsideOf, ok ? done!.text : null, run.ended);
        }
        if (!(run.result === 'error' && !done) && run.result !== 'limited') markSeen(chat.id, harness, done?.sessionId, total, landed?.seen); // after the reply is saved: the harness has now seen all of it
        else renewSessionId(chat.id, harness);
        clearPendingMove(chat.id);
        run.summary = `chat: ${getChat(chat.id)?.title ?? ''}`;
        if (inboxBefore && this.active.size === 1) {
          const stamped = stampChat(inboxBefore, chat.id); // items made in this chat remember it, so their result comes back here
          if (stamped.length) this.commitOrQueue(stamped, `inbox: ${stamped.length} item(s) tied to their chat`);
        }
      }
      if (taskBefore && run.result === 'success') for (const chatId of landBackground(taskBefore, run, run.ended)) this.emit('chat', { chatId, reload: true });
      let chainBeats: string[] = [];
      if (job === 'gate') {
        if (run.result === 'success' && done) {
          const g = parseGate(done.text);
          const intents = g.intents.filter((x) => !waitsOnUser(x));
          const skipped = g.intents.length - intents.length;
          saveHeartbeat({ lastGate: { at: run.ended, decision: intents.length ? 'do' : 'ok', intent: intents[0] } });
          if (intents.length) {
            chainBeats = intents;
            run.summary = `DO: ${intents.join(' | ')}`;
            scheduleNext(c.heartbeat.minHours, 'beat in progress'); // placeholder until the beat names its own NEXT
          } else {
            saveHeartbeat({ streak: 0 });
            // A skipped pick's wait and reason were chosen for doing it, so use the default wait instead.
            const hours = skipped ? null : g.nextHours;
            const why = skipped ? 'the gate only picked items waiting on you' : g.reason;
            scheduleNext(hours, why || 'nothing worth doing');
            run.summary = `BEAT_OK · next in ${hours ?? '?'} h${why ? ': ' + why : ''}`;
          }
        } else if (run.result === 'limited') {
          saveHeartbeat({ lastGate: { at: run.ended, decision: 'error' } });
          // Retrying every half hour can't help; wait for the reset (or 6 h if unknown), past the usual max.
          const reset = run.limitResetAt ? new Date(run.limitResetAt).getTime() : NaN;
          const at = reset > Date.now() ? reset : Date.now() + 6 * 3600_000;
          saveHeartbeat({ nextAt: new Date(at).toISOString(), reason: `${adapter.label} is out of usage; waiting for it to reset` });
        } else {
          saveHeartbeat({ lastGate: { at: run.ended, decision: 'error' } });
          scheduleNext(2, `gate failed${lastStderr ? `: ${short(lastStderr, 120)}` : ''}; trying again later`);
        }
      }
      if (job === 'beat') {
        if (run.result === 'limited' && opts.scheduled && opts.slug) retryScheduled(opts.slug, opts.scheduled, run.limitResetAt);
        const n = run.result === 'success' && done ? parseNext(done.text) : { nextHours: 2, reason: 'beat did not finish; trying again later' };
        // Side-by-side beats: the last one to finish decides, and the soonest NEXT wins.
        const others = [...this.active.values()].some((a) => a.run.job === 'beat' && a.run.id !== id);
        if (others) this.beatNexts.push(n);
        else {
          const soonest = [...this.beatNexts, n].reduce((a, b) => ((b.nextHours ?? Infinity) < (a.nextHours ?? Infinity) ? b : a));
          this.beatNexts = [];
          if (soonest.nextHours === 0) chainNext(soonest.reason);
          else scheduleNext(soonest.nextHours, soonest.reason || 'no note left');
        }
      }
      appendRun(run);
      if (adapter.caps.limits === 'poll') void refreshUsage([harness], true); // 'run' harnesses brought their reading with the run
      if (job === 'scan' && run.result === 'success') {
        // Mark only the items Koji was given as seen, except ones the user changed mid-run.
        const st = loadScanState();
        const now = inboxHashes();
        for (const i of this.scanItems) if (!this.scanDirty.has(i.slug) && now[i.slug]) st.hashes[i.slug] = now[i.slug];
        saveScanState(st);
      }
      this.active.delete(id);
      if (chat) { const waiting = this.held.get(chat.id) ?? []; this.held.delete(chat.id); for (const post of waiting) post(); }
      holdAwake(this.active.size > 0);
      this.sweepDeletes();
      if (!this.active.size) this.flushPending();
      if (this.draining && !this.active.size) process.exit(0);
      this.emit('change');
      setImmediate(() => {
        // The gate's beats first (side by side if it named several); queued chats wait for them.
        for (const intent of chainBeats) this.run('beat', trigger, { intent, siblings: chainBeats.filter((x) => x !== intent) });
        this.drainQueue();
      });
    };
    launch(cmd, args);

    if (job === 'scan') addLine(this.scanItems.length ? `items: ${this.scanItems.map((i) => i.slug).join(', ')}` : 'no flagged items: reviewing open items');
    addLine(`${job} started by ${trigger} (${adapter.label}, ${s.model}${effort ? ', effort ' + effort : ''})`);
    this.emit('change');
    return null;
  }

  /** Restart requested by the supervisor (app/start.mjs): exit now if idle, otherwise after the current job. */
  drain() {
    this.draining = true; // the minute tick keeps going: reminders still fire, and it starts held messages once the hold is over
    this.drainSince = Date.now();
    if (!this.active.size) process.exit(0);
    this.emit('change');
  }

  /** Stop one run (by id), or every running job, including any processes they started. */
  stop(reason: Run['result'] = 'stopped', id?: string): boolean {
    let any = false;
    for (const [k, a] of this.active) {
      const child = a.child;
      if ((id && k !== id) || !child?.pid) continue;
      a.stopReason = reason;
      any = true;
      killTree(child.pid, child);
    }
    return any;
  }
}

// One engine per process, even across dev-server reloads.
const g = globalThis as unknown as { __kojiEngine?: Engine };
if (!g.__kojiEngine) process.on('message', (m) => m === 'drain' && g.__kojiEngine?.drain());
export const engine = (g.__kojiEngine ??= new Engine());
engine.setMaxListeners(50);
engine.start();
