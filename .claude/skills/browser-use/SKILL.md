---
name: browser-use
description: Use when a task needs interacting with a live Chrome or Microsoft Edge page through GitHub Copilot Browser, including Browser Task Groups, Agent Tabs, claimed User Tabs, run_javascript Code Mode, approvals, or sensitive-step handoff.
---

# Browser use

Copilot CLI ships a built-in `browser-use` plugin. Its own skill doesn't load in the app's non-interactive
runs, so this skill points to it. GitHub's files are licensed with the CLI, so Koji reads them in place and
never copies them into this repo.

## Steps
1. **Read GitHub's skill first:** `SKILL.md`, then `BROWSER-RUN.md`, in the plugin's skill folder. Follow those
   files for everything about the tools. Where they and this file disagree, they win, except on the limits below.
   The folder is `<pkg>/<platform>/<newest version>/plugins/browser-use/skills/browser-use/`, where `<pkg>` is
   - Windows: `%LOCALAPPDATA%\copilot\pkg`
   - macOS and Linux: `~/.copilot/pkg` (or `$XDG_STATE_HOME/.copilot/pkg`)

   In app chats this folder is already readable (the app passes it with `--add-dir`).
2. **Find the tools.** They're deferred: search for `browser-use`, then call `browser-use-list_browser`,
   `browser-use-manage_group`, and so on.
3. **No folder or no tools?** Say this run can't use the browser and why. Don't guess the tool calls from memory.

## Limits
- **Copilot CLI only.** Works in app chats on the Copilot harness and in interactive `copilot`. Not wired for
  Claude Code, pi, or Codex. Heartbeats and cycles don't get the tools, because nobody is there to approve.
- Needs Chrome or Edge open with the GitHub Copilot extension enabled.
- Diagnostics (read-only): `node <plugin>/scripts/doctor.mjs`. Repair: `node <plugin>/scripts/activate.mjs`.
  `<plugin>` is the `plugins/browser-use` folder above.
- Turn it off with `copilot plugin disable browser-use`.
