# Koji

A companion AI that lives in plain files: identity in `brain/`, memory in `memory/`, skills in
`.claude/skills/`, to-dos in `inbox/`. Any harness (Claude Code, Copilot CLI, pi, Codex) can run it, and the
web app in `app/` is its control panel and clock. Agent instructions: `AGENTS.md`. App design: `APP.md`.

Needs **Node.js** 22.12+ and **git**. Works on Windows, macOS, and Linux.

## First time
```sh
node app/up.mjs              # installs the packages, builds, and starts the app in the background
```
It also links the skills for Codex and pi, and starts a git history if the folder has none (a zip). Using a harness
without the app? Run `sh setup.sh` (Windows: `powershell -File setup.ps1`) for those two.

Open http://127.0.0.1:4321. The first page is onboarding: name the agent, add tweaks, optionally bring in a
v1 folder, and set a password. The app **starts paused**: nothing runs until you press **Resume**.

## Start, rebuild, port
`node app/up.mjs` is the one command, run from any folder:
- **Not running:** builds and starts it in the background (log: `logs/app.log`).
- **Running:** rebuilds and restarts it once the current job finishes. A failed build keeps the old app running.
  An optional reason shows in the status: `node app/up.mjs "why"`.

**Custom port** (default 4321). Set `PORT` once; the instance remembers it in `state/app.json`, so later
`node app/up.mjs` runs (yours or the agent's) use the same port without setting it again.

```sh
PORT=4322 node app/up.mjs                       # macOS / Linux / Git Bash
$env:PORT = 4322; node app/up.mjs               # Windows PowerShell
set "PORT=4322" && node app/up.mjs              # Windows cmd
```
Use a different port for each agent on the same machine (e.g. Koji on 4321, a second agent on 4322). A port change
takes effect on the next fresh start, so stop the app first if it's running.

**Stop:** end the supervisor, whose pid is `supervisorPid` in `state/app.json`.
```sh
kill <supervisorPid>                            # macOS / Linux
taskkill /PID <supervisorPid> /T /F             # Windows
```
**In a terminal instead:** `cd app && npm start` runs the same supervisor in the foreground (Ctrl+C stops it).
`HOST` (default `127.0.0.1`) and `KOJI_HOME` (default: the folder above `app/`) can be set the same way as `PORT`.

## What runs on its own
While the app is running and not paused, a clock checks every 10 minutes. Three kinds of run, each with its own timer.
Times and models are defaults; change them in Settings (`state/control.json`).

| Run | When | What it does | Model |
| --- | --- | --- | --- |
| **Heartbeat** | The agent picks the next check-in itself, 9–30 min apart by default (`minHours`/`maxHours`). | A free digest and a tiny gate (~$0.001) look at the inbox, projects, and goals. Gate says `BEAT_OK` (nothing, no cost) or `DO: <step>`, and only then does a full beat run. This is the *doing* run: finishes requested work, takes the next step on a project or goal. | Gate Haiku 5.5, beat Sonnet 5.5 |
| **Dream** | Once a day (24 h since the last `dream cycle:` commit). | *Remembering.* Turns daily notes and recent chats into memory notes and tidies the inbox. | Sonnet 5.5 |
| **Improve** | Twice a day (12 h since the last `improve:` commit). | *Getting better.* Looks for one way to be more useful, then makes a small reviewable change to its own files or proposes it in the inbox. | Opus 5.5 |

How they relate: dream and improve are fixed timers and never come from the heartbeat. The heartbeat is the only one that
decides for itself whether there is anything worth running. Missed time never piles up: after downtime each due cycle runs once.
Jobs run one at a time and wait for chats; quiet hours (23:00–07:00 by default) allow work but no nudges to you. Every run
shows on the Status page with its cost, and **Pause** stops all of it. A fourth, cheap run, the inbox scan, fires every 30 min
only when inbox files changed.

## From your phone
Use the app from your phone, from anywhere, with [Tailscale](https://tailscale.com): a private network between your own
devices, free for personal use. Takes about ten minutes. Stuck? Ask your agent in the app to walk you through it.

1. **On the computer that runs the app,** install Tailscale from https://tailscale.com/download and sign in.
   On Linux, then run `sudo tailscale up`.
2. **On your phone,** install the Tailscale app and sign in **with the same account**. Leave it switched on.
3. **Share the app.** On the computer, with the app running:
   ```sh
   tailscale serve --bg 4321                       # use your port
   ```
   The first time, it may give you a link to turn on HTTPS. Open it and say yes. Your computer's name and your
   network's name then appear in a public list of security certificates, so don't use anything private as a name.
   The app itself stays reachable only from your devices.
4. **Get the address:** `tailscale serve status` shows it. It looks like `https://<machine>.<tailnet>.ts.net`.
5. **Open it on the phone** and sign in with your app password.
6. **Add it to the home screen.** Android (Chrome): menu, then **Add to Home screen**. iPhone (Safari): **Share**, then
   **Add to Home Screen**.
7. **Turn on notifications** (optional). Open the app from the new icon, then Status → Setup → This device →
   **Phone notifications**, and press **Send test**.

**If it doesn't work**
- **`tailscale` isn't found on a Mac:** use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` in its place.
- **Access denied on Linux:** put `sudo` in front.
- **The page won't load:** check that Tailscale is on for both devices and the computer is awake, then that the app
  opens on the computer itself at http://127.0.0.1:4321.
- **To stop sharing:** `tailscale serve --https=443 off`.

Use `serve`, never `tailscale funnel`: funnel puts the app on the open internet.

**Two agents on one machine.** Each needs its own app `PORT` and its own HTTPS port in Tailscale (443, 8443 or 10000).
Set `TS_HTTPS_PORT` for the second one (remembered like `PORT`) so its terminal lands on the right port:
```sh
tailscale serve --bg --https=443  4321          # Koji: https://<machine>.<tailnet>.ts.net
tailscale serve --bg --https=8443 4322          # second agent: https://<machine>.<tailnet>.ts.net:8443
```
The login cookie is named after the app port, so the two logins don't overwrite each other.

## A new agent
Use the **New agent** card on the Status page, or run `node app/new-instance.mjs <new-folder>`. It copies the
app, skills, and soul with fresh memory and nothing personal. Then do **First time** in the new folder.

**Updates.** A copy gets a newer engine from its own Status page: the **Engine** card checks, lists what would
change, and **Apply update** brings it in as one commit (**Undo update** takes it back). A **What's new** chat then says what changed. Its own memory, inbox, and edits to
engine files are kept. The source is the base repo, https://github.com/JTBroad/koji-core (the newest `v*` tag), or
the folder a copy was made from. By hand: `node app/sync-engine.mjs <git-url-or-folder> [--apply]`. Don't use
`git merge` for this: onboarding writes the agent's name into engine files, and the sync allows for that.

**Sending a change back.** `node app/propose.mjs --branch <name>` makes a branch with only your engine changes,
scanned for secrets and personal paths, ready for a pull request to the base repo. `START-HERE.md` has the steps.
Clone the base repo, don't work in a fork, and never push your own branch anywhere public: it holds your notes.

## Permissions
No `.claude/settings.json` (Claude Code) ships yet, and engine updates don't carry one. If you add one to open the common
tools: keep destructive commands (`rm -r`, force push, `reset --hard`, `git clean`) on `ask`, and leave `git` and `node`
out. Background runs (heartbeat, inbox scan, phone chat) stay narrow: the app blocks every allow rule it didn't ask for.
Per harness:
- **Claude Code:** nothing ships. Hand runs ask as usual.
- **Copilot CLI:** add Koji's folder to the trusted folders in `~/.copilot/config.json`.
- **Codex:** no file ships. Hand runs ask as usual. Background runs already use `--sandbox`.
- **pi:** no permission prompts, so nothing to set. Its background runs can't be narrowed.

Check your file: `node app/claude-deny-test.mjs`. Keep `git` and `node` out of it: deny beats allow, so a rule
there would also block a background run's own commits.

## License
MIT. See `LICENSE`. It ships with every copy and with engine updates.
