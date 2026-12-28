# Koji App — Design

The web app is Koji's **control panel and clock**. It runs on the home-base machine,
and the user reaches it from any device over Tailscale. **One app manages one instance.**

**Principle:** files are the database, harnesses do the work, the app is the control panel
and the clock. The app never holds state the files don't. If it's down, Koji is paused, not lost.

---

## Screens

### 1. Status (home)
The control panel. One glance answers "what is Koji doing?"
- **State:** Running / Paused, with a big **Pause / Resume** toggle.
- **Now:** the current job (chat or a cycle), harness, model, elapsed time, a live log tail, and a **Stop** button.
- **Next:** when the dream and improve cycles are next due, with **Run now** buttons.
- **Recent runs:** the last ~10 runs: job, result, cost, and a link to the commit it made.
- **Spend:** this month's known cost (API-equivalent on a subscription), against the monthly cap if one is set.

### 2. Inbox
Reads and writes `inbox/*.md`.
- Linear-style (2026-10-10): a sidebar of views (All, General, projects), Open / Later / Done tabs, and dense rows grouped
  by status (Koji is on it, Waiting on you, Koji's) with status icons. Keys: j/k, Enter, c, Esc.
- Clicking a row opens the item page (`?i=<slug>`): description, an activity timeline, a reply composer, and a properties
  panel (status, who's next, project, waits on, schedule, file). **Schedule** sets `remind:`/`repeat:`: a phone reminder on your items, a timed run on Koji's (the clock starts it, before scans and cycles; `lib/reminders.ts`). **Run now** starts a heartbeat beat on that item, on the
  model in the picker next to it (chat's picker, `src/scripts/picker.ts`), saved to the item as `harness:`/`model:`/`effort:`.
  No choice = the heartbeat's model.
- A leading `[Word]` in an item title (a section's tag) gets a small chip.

### 3. Memory
Reads `memory/`, `pages/`. Read-only for now. Koji edits memory, and the user reads it.
- The index rendered, notes rendered from markdown with clickable `[[links]]` and **computed backlinks**.
- Each `memory/` subfolder (a section) shown separately, under its own heading.
- Pages listed and opened full-screen.
- Simple text search.

### 4. Chat
- Pick a **harness** (Claude Code / Copilot CLI / pi / Codex / Antigravity / Grok / OpenCode) and a **model** (rows from `brain/router.md`).
- Each reply shows **which harness and model answered**, plus cost when known.
- Keep a session list and continue old sessions (the harness keeps its own session for context).
- **The app keeps its own archive** of every chat: `archive/chats/<YYYY-MM>/<chat-id>.jsonl`, one line
  per message `{time, role, text, harness, model, costUsd}`. It's plain text and the same format for every
  harness. The dream cycle reads this archive instead of digging through each harness's session folder.
  (Sessions run outside the app, e.g. Claude Code directly, are still found in the harness folders.)
- **One list:** tasks and chats share the chat list: Upcoming, Needs you, then threads. Each task has its own thread, so a
  reply or a tapped choice is answered there, and background results land there. **One at a time** in the Needs you header
  steps through them, with 6 seconds to undo an answer. Upcoming opens a look-only calendar. **Later** and **Remind me** work
  on normal chats too. On by default; the list's ⋯ menu goes back to the classic list. The Inbox page still works.
- **Voice (optional, runs on this computer, no cost per use):** Status → Setup → **Voice** → **Install**. It says what's missing,
  shows progress, and has Stop and Remove. It gets the mic part (about 500 MB) and a speaking voice (about 200 MB, English, needs
  Python 3.9+). The mic needs the app's https address, or the computer it runs on. From a terminal: `node app/voice-model.mjs`
  and `node app/voice-out.mjs`, each with `remove`. With both, the wave button in chat turns the message box into a voice bar:
  tap to talk, or hands-free. Voice and speed are in the same Setup section. Above the bar, the third choice
  (Say "<name>") is hands-free that waits for the agent's name. The name starts a talk, follow-ups don't need it, and
  "thanks, <name>" or 30 seconds of quiet ends it. It works from the name the agent was given at setup. If the mic spells that name
  wrong, press Start at **Teach <name> its name** in the same Setup section and read three short lines; tap a learned spelling to forget it.
  Without them, the voice button stays hidden and Read aloud uses the browser's voice.
- **Long replies:** a reply may run 12 hours and is stopped after 2 hours of silence (`chatMaxMinutes` and
  `chatQuietMinutes` in `state/control.json`). Background work waits while a chat replies.
- **OpenCode and local models (optional, off by default):** install `@opencode/cli`, then switch OpenCode on in Status → Setup → Harnesses.
  It needs an `opencode.jsonc` in this folder with `"instructions": ["brain/soul.md", "brain/user.md", "brain/voice.md"]`, since it doesn't read `CLAUDE.md`.
  Also set `"websearch"` there (`{ "provider": "exa" }`, or `false`): left unset, a reply that searches the web fails.
  For a model on this computer, write `state/local-model.json` (what to run; format at the top of `app/local-model.mjs`, plus `"provider"`: its name in OpenCode's
  config). The app starts that server when a chat needs it. `node app/local-model.mjs start | stop | status` does it by hand.
- **Grok Bot link (optional, off by default):** Status → Setup → Grok Bot. Jobs go out by webhook, and results come back through
  a write-only door on your tailnet. Read the `grok-bot` skill first, because the Tailscale fence has to come before the switch.
- **Web app only:** all four above, plus project cards, the Brief panel, side-by-side runs, broadcast mode, read aloud and
  Copy prompt. (`node app/grok.mjs` works from any harness, but the result shows up in the app.)
  In a plain Claude Code, Copilot CLI, pi or Codex session you get the skills and the `projects/<name>/brief.md`
  rules, nothing else.
- **Size watch:** the Status page shows the archive size. Past a threshold (default 100 MB, set in
  `state/control.json`) the app adds one inbox item for the user with options: compress months older
  than N, move old months to another folder or drive, or delete months older than N. Nothing is
  removed without the user choosing.

Mobile-first layout: the user will check this from a phone.

**Terminal page** (`/terminal`, added 2026-10-09). A real shell on the home machine in the browser (xterm.js),
mainly to run `claude` or `pi` from the phone. Shells live in `app/term-host.mjs`, a separate process the supervisor
starts once, so app rebuilds don't kill them; they keep running when the tab closes and replay recent output on
reattach. Off by default (`state/terminal.json`); turning it off closes every shell and removes `/term` from
`tailscale serve`. Opening a shell needs the password again (a 12-hour signed ticket). Port: app port + 10.
Safety checks: run the host, then `node app/term-host-smoke.mjs`. Windows and macOS use node-pty's prebuilt
binaries; Linux builds it (needs make, g++, python3).

---

## Engine (server side)

```
app/
  src/pages/            Astro pages: status, inbox, memory, chat (+ api/ routes)
  src/lib/runner.ts     runs one job: spawn a harness CLI, stream output, record the run
  src/lib/clock.ts      every 10 min (and at startup): if not paused and a cycle is due, run it
  src/lib/harnesses/    index.ts: one small adapter per CLI (Claude Code, Copilot CLI, pi, Codex); claude.ts: Claude Code's command builder
  src/lib/files.ts      read/write inbox, memory, pages, state
  term-host.mjs         terminal host: shells for the Terminal page (outlives rebuilds)
```

**Runner.** Spawns the harness CLI as a child process (Node `spawn`, which works the same on
every OS) with streaming JSON output:

| Harness | Command shape | Cost cap |
| --- | --- | --- |
| Claude Code | `claude -p --output-format stream-json --model … --max-budget-usd …` | per run, enforced by the CLI |
| pi | `pi -p --mode json --model anthropic/…` | none in the CLI; the app checks the monthly cap before starting |
| Copilot CLI | `copilot -p … --output-format json --model claude-sonnet-5.5 --session-id … --allow-tool=…` | none (subscription: premium requests); same as pi |
| Codex | `codex exec --json --sandbox workspace-write [-m …] -c model_reasoning_effort=… [resume <thread>] …` (from the docs; untested until installed) | same as pi |

Every run streams to `logs/<date>-<job>.jsonl` and appends one line to `state/runs.jsonl`:
`{id, job, harness, model, started, ended, result, costUsd, commit}`.

**Chats side by side, cycles one at a time** (changed 2026-10-06, was "one job at a time"; 2026-10-10: chats may also
start while a cycle runs). Up to `maxChats` chats (default 3, `state/control.json`) can reply at once, each with its own
Stop, and beside one running cycle. Dream, improve, scan, heartbeat, and Test run one at a time and wait until no chat is
replying; while one runs, chat says so with a Stop button, and new chats still start. Agents share the working tree, so
each commits only its own paths (AGENTS.md).
**Queue:** a message sent when there's no room (that chat still replying, or `maxChats` chats reached) waits
in `state/queue.json` and shows under its chat with Edit and Cancel. The engine starts queued messages in order as
soon as there's room, before any cycle, even while paused, and the queue survives a restart. With a reply in progress,
the composer's button is Stop when empty and Queue when there's text.
**Drafts:** unsent text stays with the thread it was typed in (each chat, each task, the new chat screen, side chats), in this
browser only (`app/src/scripts/drafts.ts`, test `app/drafts-test.mjs`). Files and voice typing that finish after you switch go to the thread they were meant for.
Chats share one working tree, so each commits only the files it changed (`AGENTS.md` rule). Two chats editing
the same file is still possible: the last write wins, and both commits show it. A run's recorded commit may be
another chat's when they overlap. Tested on a scratch instance: two chats overlapping, a repeat send to a busy
chat refused, a cycle refused while chats ran, and Stop on one chat leaving the other running.

**Harness per job is a setting**, not hard-coded: `state/control.json` holds
`dream: {harness, model, maxUsd, maxMinutes}` and the same for improve, scan, and heartbeat (one harness for its check and beat).
`harnesses: {claude, copilot, pi, codex}` says which ones are options. Only Claude Code is on by default; the Status page's
**Harnesses** card switches them on, shows whether each is installed, and has a **Test** ping per harness. A harness a job
still uses can't be switched off. A job whose harness is off or missing doesn't run, and its card says why. **Every run has a time limit**
(`maxMinutes`), so harnesses without a dollar cap are still bounded. Subscription runs show
"subscription" instead of a dollar cost.

**Clock.** Every 10 minutes and at startup: if not paused, check git for the last
`dream cycle:` / `improve:` commit. If one is due, run it **once**. Downtime never piles up.
Manual runs count. Dream runs before improve.

**Control and state files** (instance data, gitignored):
- `state/control.json`: `{ "paused": true, "monthlyCapUsd": null, "dream": {model, effort, everyHours, maxUsd, maxMinutes}, "improve": {...} }`.
  `null` for `monthlyCapUsd`, `maxUsd`, or `maxMinutes` means no limit (empty field in Settings). Monthly cap
  defaults to none (subscription); per-run limits default to $0.50/20 min (dream) and $1/30 min (improve). **Every model run passes an explicit effort**
  (Haiku 5.5 high, xhigh for the heartbeat gate; Sonnet 5.5 high, Opus 5.5 medium).
- `state/runs.jsonl`, `state/chats.json`, `state/auth.json`, `logs/`, `archive/` 

**Live updates:** Server-Sent Events from one `/api/events` stream (run started, log line, run ended).

---

## Stack
- **Astro** (Node adapter) + **Tailwind**. **React** only where needed (chat, live status).
- No database, no auth library, no queue library. Node is the only runtime requirement.
- Cross-platform by construction: Node + `spawn` + relative paths.

## Access and boot
- The app binds to `127.0.0.1` only. **`tailscale serve`** exposes it over HTTPS inside your
  tailnet. It's never public, because this app can launch agents.
- **Login on top of Tailscale** (decided). Single user. On first run the app asks the user to set a
  password in the browser, stored only as a salted hash (Node's built-in `scrypt`) in `state/auth.json`.
  Sessions use an HttpOnly, Secure, SameSite=Strict cookie, and login attempts are rate-limited. No auth
  library. **Reset:** delete `state/auth.json` on the home machine (needs physical or SSH access).
- Start at boot: one small script per OS (Windows service / launchd / systemd user unit),
  all running the same `node` command.

## Build order
Each step is usable on its own:
1. **Runner + clock + Status page.** The loop engine works. Cycles get scheduled.
2. **Inbox.**
3. **Memory viewer.**
4. **Chat.**

---

## How to run (Windows, macOS, Linux)
```
node app/up.mjs      # installs packages if needed, builds, starts in the background, http://127.0.0.1:4321 (log: logs/app.log; other port: see README.md)
```
- **Rebuild and restart:** run `node app/up.mjs "why"` again (Koji does this after changing app code), or press
  **Rebuild app** on the Status page. `start.mjs` is a small supervisor: it builds into `dist-next/` while the old
  server keeps serving, waits for Koji's current job to finish, swaps the build in, and restarts the server. A failed
  build leaves the old app running and reports the error. A crashed server is restarted (at most 5 times in 10 min).
  Status: `state/app.json`. Build output: `logs/app-build.log`. Changes to `start.mjs` itself need a manual restart.
- **Tests:** `node app/test-all.mjs` runs every test in `app/`, a few at a time (about 25 s, no model calls). Add a word to run
  only matching ones: `node app/test-all.mjs chat`. It lists what it skips. Run it after changing app code.
- **In a terminal instead:** `npm start` runs the same supervisor in the foreground (Ctrl+C stops it).
- **First visit:** set a password (10+ characters). The app **starts paused**, so nothing runs until you press Resume.
- **Heads-up:** no dream cycle has ever run, so pressing **Resume** starts one right away. That costs up to the
  per-run cap ($0.50 by default). Try **Test** on Claude Code in the Harnesses card first (under a cent) to confirm it works.
- **From other devices:** on the home machine run `tailscale serve --bg 4321`, then open
  `https://<machine>.<tailnet>.ts.net` from any device on your tailnet. Step by step: **From your phone** in `README.md`.
- **Dev mode:** `npm run dev` (hot reload). The clock runs in dev too.
- `KOJI_HOME` can point the app at a different instance folder (default: the folder above `app/`).

## Build status
- [x] **Step 1:** runner, clock, Status page, login. Tested against a scratch copy: setup and login,
  the auth guard, harness check, the one-job lock, live log, Stop, run history, settings, and a phone-width layout.
- [x] **Step 2:** Inbox: list (open/done), new item, add update, hand off, done/reopen, section tag,
  rendered markdown. Each change is committed (`inbox: … via app`), held until after a running job.
- [x] **Inbox scan:** every 30 min (setting) the app checks the inbox files for free: new items for Koji,
  fresh `(user)` updates, changed Koji items. Only if something needs Koji does it start Sonnet 5.5 (medium)
  with the list (skill `inbox-scan`). **Run now** on an inbox item is a beat on that item (see Inbox), not a scan; Run now on the Status card scans everything. Only items Koji was given are marked seen,
  and edits made mid-run stay flagged. Failed scans back off (30 → 60 → 120 min… max 24 h).
  One tested item run: correct answer, item updated and closed, $0.21.
- [x] **Heartbeat** (Koji's agency: requested work, its own tasks, agreed goals; Koji picks the next check-in): the app builds a free digest, then a
  Haiku 5.5 xhigh gate (no tools, run outside the repo: about 2k tokens, ~$0.001) says `BEAT_OK` or `DO: <intent>` plus `NEXT: <hours>`.
  Only `DO` starts a Sonnet 5.5 (medium) beat (`heartbeat` skill: at most 1 nudge/day, prep, follow-through, or 1 thought;
  ends with NEXT). Next beat clamped to `minHours`–`maxHours` (default 0.15–0.5 h; see `lib/control.ts`). Quiet hours 23:00–07:00 local time: Koji may work, but no nudges.
  Items it files carry `from: heartbeat`. **Trial scorecard** (14 days) on the Status card: checks · beats · filed ·
  acted on · cost. Kill rule: under ~1 useful beat a week means turn it down or off.
- [x] **Step 3: Memory viewer** (`/memory`). The rendered `_index.md`, each section's notes under their own heading, pages,
  a "not in the index" list, and plain text search (`?q=`). Each note shows tags, its date, clickable `[[links]]` (dashed
  when the note doesn't exist yet), computed backlinks, and its file path. Pages open full-screen at `/pages/<slug>`
  under a CSP sandbox, so their scripts can't use the app's login or API. Read-only, always read fresh from disk.
- [x] **Step 4: Chat.** Per-chat harness, model, and effort. Claude Code sessions resume
  across messages (verified: a follow-up quoted the first question). Live streaming, tool activity, Stop, one-job lock
  with a busy banner. The archive is `archive/chats/<YYYY-MM>/<id>.jsonl` plus `state/chats.json`, with an hourly size
  watch (`archiveWarnMB`, default 100) that files an inbox item with options. pi adapter written (`--mode json`,
  `--session-id`) but untested until pi is logged in. Codex shows "not installed" until it is.
- [x] **Self-rebuild:** `app/up.mjs` plus the supervisor in `start.mjs` (see How to run). Tested on a scratch clone:
  fresh start, rebuild after a code change, broken build (old app kept serving), killed server (auto-restarted), and a
  restart requested mid-job (it waited for the job, which finished and was recorded). [ ] Start-at-boot scripts.

## Known gaps
- **API security:** state-changing requests must come from `127.0.0.1`/`localhost` or an `https://*.ts.net`
  origin, on top of login and SameSite=Strict cookies.
- A **stopped or timed-out run has no cost recorded** (Claude Code only reports cost at the end), so monthly
  spend undercounts it. The per-run `--max-budget-usd` still bounds it.
- App runs use `--no-session-persistence`, so harness transcript folders hold only real user conversations
  (what the dream cycle and the heartbeat's "user last active" read).
- **Harness adapters** (chat and every job): Claude Code (tested), Copilot CLI (tested 2026-10-05: streaming, session resume, multi-line
  prompts, allowlist enforced, Koji identity and skills load), pi (written; untested, needs a pi login), Codex (written from the docs;
  untested, not installed). What each one can do ($ cap, allowlist, web, resume, usage bars) is the `caps` field on its adapter in
  `app/src/lib/harnesses/index.ts`, shown as badges on the Harnesses card and the new-chat screen. On Windows, npm-installed CLIs run as `node <script>` instead
  of through their `.cmd` shim, because cmd.exe cuts arguments at a newline.
- **Browser use (Copilot CLI chats only).** Copilot CLI ships a built-in `browser-use` plugin that drives Chrome or Edge through the
  GitHub Copilot browser extension. Chat runs keep its MCP server and allow its tools (`--allow-tool=browser-use`); they turn off only
  `github-mcp-server` and `githubiq`. Background runs (heartbeat, cycles, scans) and answer-only runs still pass
  `--disable-builtin-mcps`, since nobody is watching the browser's approval prompts. The plugin's own skill doesn't load in `-p` runs,
  so the `browser-use` skill points the chat at it, and chat runs add the plugin's skill folder with `--add-dir` (newest installed
  package that has it, `copilotBrowserSkillDir()`). GitHub's files aren't copied here: they're licensed with the CLI, which allows no
  modified or standalone copies (2026-12-13). Not available on Claude Code, pi or Codex. Turn it off with
  `copilot plugin disable browser-use`. Tested 2026-11-18 on Copilot CLI 1.0.114, Windows.
- **Copilot CLI models, cost and limits.** The model picker lists what Copilot offers this account: the app asks `copilot --acp`
  (`session/new`) and caches the answer in `state/copilot-models.json` (re-read at app start and every 6 hours). Cost is estimated
  from the session's AI credits (1 credit = $0.01); a chat turn is charged the difference from where the session stood before it.
  An out-of-quota error (402) counts as a usage limit, and the heartbeat then waits for the reset (or 6 hours) instead of retrying.
- **Effort a model refuses.** If a harness says a model "does not support reasoning effort", the run starts once more without it,
  and the pair is remembered in `state/effort-unsupported.json` so later runs skip it. Any harness. Test: `node app/effort-retry-test.mjs`.
- **Chat folders.** The folder box suggests folders other chats use, then project paths. Changing the folder of a started chat
  moves it (it asks first, and only while the chat is idle): the next message starts a fresh session there with a handoff.
  Sending to an archived chat brings it back to the list.
- **Install name.** `/manifest.webmanifest` is built per request from the agent's name, so a phone installs the app under that name.
- Every run loads Koji's files plus the harness's own tools, about 37k tokens (~$0.02–0.03 even for a ping).
  Worth trimming later.

## Decisions (2026-10-02)
1. **One job at a time** for now. (2026-10-06: chats may now run side by side; cycles still run alone. See Engine.)
2. **Cycles run on Claude Code by default**, and the harness is a per-cycle setting, because Codex
   (subscription) is coming soon. Every run has a time limit.
3. **Login on top of Tailscale:** single user, hashed password, secure cookie.
4. **The app keeps its own chat archive** (`archive/chats/`), plus a size watch that offers options when it grows too big.

## Open questions
- **Backups.** `archive/` and `state/` are gitignored (so the user can delete old months for real).
  That also means they're not backed up with the repo. A backup plan is needed eventually.

## Subscription usage (2026-10-05)
The Status page's Harnesses card shows each subscription's usage as bars with reset times (`state/usage.json`, `app/src/lib/usage.ts`).
Claude Code: session (5 h) and weekly windows, read from the `rate_limit_event` every Claude run already emits (free; **Test** refreshes it).
Copilot CLI: the monthly premium-request budget from `gh api copilot_internal/user` (an undocumented endpoint Copilot's own footer uses;
needs `gh` logged in to the same account), re-read every 15 min while Copilot is switched on and after each Copilot run.
Codex: the last rate-limit snapshot in `~/.codex/sessions` (format unverified until Codex is installed). pi: API key, nothing to track.

## Onboarding and new instances (2026-10-05)
- **New agent:** `node app/new-instance.mjs <new-folder>` copies the engine (app, skills, `AGENTS.md`,
  `CLAUDE.md`, `APP.md`, setup scripts, `brain/router.md`) plus `brain/soul.md` and `voice.md`, and starts fresh with a blank
  `brain/user.md`, `memory/`, `inbox/`, `pages/`, `projects/`, and `GOALS.md`. Only files git tracks (or would) come over,
  so no state, logs, chats, or builds. It makes its own git repo with one commit.
- **From the app:** the Status page's **New agent** card browses folders on the home machine (server-side, so it works from a phone),
  and you pick only the folder: **Clone here** uses it if it's empty, else a fresh `koji-copy` (`-2`, …) folder inside it, then runs
  the script (`/api/instances`). The copy is named on its own first page (onboarding). It refuses a target inside this agent.
- **Engine updates (copies only):** a copy has `.engine-version`, and its Status page shows an **Engine** card. It dry-runs `app/sync-engine.mjs` against the main Koji folder (found from `.engine-version`'s `from`, or pasted once and remembered in `state/engine-source.json`; an exported bundle works too) and says "Up to date" or lists what would change. **Apply update** writes one commit and asks the supervisor to rebuild. **Undo update** (or `node app/sync-engine.mjs --undo`) takes the last one back, whatever was committed since, and that version stays away until a newer one. Dirty inbox or memory files don't block it, only uncommitted engine files do. API: `/api/engine-update`. The main Koji never shows the card. A copy made before this existed needs one terminal run (`node app/sync-engine.mjs <path> --apply`) to get the card.
- **What's new (copies only):** `app/whats-new.md` has 1 to 5 plain lines per version. After an update the app posts them in one chat, "What's new",
  which comes back to the top of the list, unread (`app/src/lib/whats-new.ts`, at app start, no model call). Questions there work like in any chat. Off switch on
  the Engine card. `## vX.Y.Z (important)` in that file makes copies take the version at their next hourly check. An automatic update that can't go in files one
  task for the user and closes it when an update does; a check that can't reach the source only does so after 3 days. Terminal: the dry run prints the same lines.
- **Onboarding** is the first-run page (no `state/auth.json` yet): name, optional tweaks, optional starting goals, optional v1 folder, password.
  Starting goals go under "The Goals" in `GOALS.md`; four items are filed either way (`app/src/lib/starter.ts`): the `get-to-know-you` interview for the agent, and three starters for the user (test a harness, connect the phone, first dream cycle).
  The name lives in `brain/soul.md`'s heading. Onboarding renames "Koji" (whole word) in the agent's own text: `AGENTS.md`,
  `APP.md`, `README.md`, `brain/`, and every skill. Memory, inbox, and goals are history, so they stay as written. `AGENTS.md` gets a note
  that lowercase `koji` in file formats (`for: koji`, `(koji)` tags) means the agent. The app's code keeps saying "Koji" and
  shows the real name everywhere: `named()` on the server (messages, prompts, inbox text), `AGENT` in the browser (set by the
  layout), and inbox `(koji)` tags shown as the name. A rename needs no rebuild. Tweaks become a **This Instance** section at the end
  of the soul. A v1 folder (checked to exist) becomes an inbox item that the `migrate-v1` skill works through one phase per
  run once the app is resumed (or with **Run now** on the item). One commit: `onboarding: …`.
- Tested on a scratch instance: create, install, build, onboarding over HTTP (rename, tweaks, v1 path; a missing
  path is refused), the commit, and the renamed nav. Not yet tested: a real `migrate-v1` run.
