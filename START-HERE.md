# Start here

This folder is a companion AI agent. Its identity, memory and skills are plain files you can read and edit,
and a small local web app runs it. It starts with no memory of you: onboarding gives it a name and a direction,
and it learns the rest by working with you.

## What it costs
The agent does its thinking through **your own** Claude Code or GitHub Copilot CLI (or pi, or Codex). Its work
counts against that subscription or API account, just like using the CLI yourself. Nothing here charges you
separately.

- **The first run costs nothing.** The app starts **paused**, and nothing runs until you press **Resume**.
- **Each background cycle** (memory consolidation, self-improvement, working on its to-do list) has a per-run cap,
  $0.50 by default, and you can set a monthly cap in Settings.
- **Chat costs** about what the same conversation would cost in the CLI.
- Press **Test** on a harness first (under a cent) to check that it works.

## You need
- **Node 22.12+** (https://nodejs.org) and **git** (https://git-scm.com).
- At least one harness, installed and logged in. For example, Claude Code: `npm install -g @anthropic-ai/claude-code`,
  then run `claude` once to log in.

## Get it
Clone the base repo into a folder named for your agent. **Clone it, don't work in a fork**: a fork of a public repo is
public, and this folder will hold your private notes.
```
git clone https://github.com/JTBroad/koji-core my-agent
cd my-agent
git remote set-url --push origin DISABLED
```
The last line stops a stray `git push` from sending your notes anywhere. (Got a zip instead? Unzip it and carry on.)

## Set it up
Open a terminal in the folder and run these two commands. They're the same on Windows, macOS and Linux.

```
node app/doctor.mjs
node app/up.mjs
```

Then open **http://127.0.0.1:4321**. Set a password, then do onboarding: name your agent, pick your time zone, and say
what it's for.

`doctor` checks Node, git, your harnesses, the port and the build tools, and tells you in one line what to fix.
Run it again any time something seems off.

## If something goes wrong
- **Port 4321 is taken.** Set `PORT` to another port (e.g. 4322) when you run `node app/up.mjs`. It's remembered.
- **Linux: the web terminal is off (node-pty didn't build).** It needs C++ build tools
  (`sudo apt install build-essential python3`), then `cd app && npm install`. It's optional, and everything else works without it.
- **macOS: same thing.** Run `xcode-select --install`, then `cd app && npm install`.
- **It says git could not commit.** Set your name once: `git config --global user.name "Your Name"` and
  `git config --global user.email you@example.com`, then run `node app/up.mjs` again.
- **The app won't start.** `node app/up.mjs` says why. A failed build leaves nothing broken, so fix it and run it again.

## Then what
Talk to it in the app (or in your harness, from this folder: it reads `AGENTS.md` first). Its to-do list is
`inbox/`, its memory is `memory/`, and every change it makes to itself is a git commit you can read and revert.
`README.md` and `APP.md` have the details.

**Want it on your phone?** Follow **From your phone** in `README.md`, or ask your agent to walk you through it.

## What is yours, what is shared
- **Yours, never shared:** `brain/` (who the agent is and who you are), `memory/`, `inbox/`, `pages/`, `projects/`,
  `GOALS.md`, `archive/`, `downloads/`, `state/`. They live only in this folder.
- **Shared with the base repo (the engine):** `app/`, `.claude/skills/`, `AGENTS.md`, `README.md`, `APP.md`, the setup
  scripts. You can edit these too; updates keep your edits.

Your agent commits its notes to git in this folder. That is your history and your undo. **Never push this folder's
branch to a public place**, and don't add a public remote to it. For a backup, use a private repo you own.

## Updates
Updates come from the base repo, https://github.com/JTBroad/koji-core. Each release is a tag (`v0.1.0`, `v0.2.0`, ...).
The **Engine** card on the Status page checks for a newer one, lists what would change, and applies it as one commit
(**Undo update** takes it back, and that version stays away until a newer one). Your own edits are kept; a file changed on both sides is merged, or kept as yours with
the incoming text saved next to it. By hand, it is the same thing:
```
node app/sync-engine.mjs https://github.com/JTBroad/koji-core          # what would change
node app/sync-engine.mjs https://github.com/JTBroad/koji-core --apply  # one commit
node app/sync-engine.mjs --undo                                        # take the last one back
```
After an update, a chat called **What's new** comes to the top of your list. Ask about any of it there. If an update can't go in,
you get a task that says why.

Use this, not `git merge origin/main`. Onboarding wrote your agent's name into engine files, so a plain merge
conflicts in every one of them. The sync knows about the name.

## Send something back
Built a skill or a fix others could use? Send it as a pull request.
1. Commit your change here as usual.
2. `node app/propose.mjs --branch my-change -m "what it adds"`. It makes a branch that starts at the base repo's own
   commit and holds only your engine changes, with your agent's name put back to the base name. It scans for secrets
   and personal paths first, and refuses if it finds any.
3. Read it: `git show my-change`. It is everything that will be public.
4. Fork the base repo on GitHub, then push **only that branch** to your fork and open the pull request:
   ```
   git remote add fork https://github.com/<you>/koji-core
   git push fork my-change
   gh pr create --repo JTBroad/koji-core --head <you>:my-change --fill
   ```
Never push your main branch to the fork. It has your notes in it.
