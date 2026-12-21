---
name: inbox-scan
description: >
  Koji's quick inbox pass: pick up new items assigned to Koji and respond to the
  user's updates on existing items. The Koji app runs this when inbox files changed
  (it passes the list); in a harness, run it when the user says "check the inbox",
  "anything for you in the inbox?", or "inbox scan". Model: Haiku 5.5, xhigh effort.
---

# Inbox Scan

A short, responsive pass over `inbox/`. Use the `inbox` skill's file format. **Only look at
the items you were given** (the app lists them). In a harness with no list, use items changed
since the last `inbox scan:` commit (`git log -1 --grep="^inbox scan" --format=%cI`).

## For each item, decide in this order (stop at the first match)
1. **Follow its skill.** The item names a skill (e.g. `migrate-v1`)? Do one step of that skill, as
   it describes. Its rules win over this skill's, including where it may edit `brain/`.
2. **The user said delete, remove, drop, or skip it?** Add `delete: yes` to the frontmatter and an update
   line saying so. Don't remove the file yourself (the harness blocks `rm`/`git rm` unattended); the app
   deletes marked items right after the run and commits it.
3. **The user said hold, pause, later, or not now?** Reply to confirm and keep the item `open`.
   A hold is not a done: never close it.
4. **The user approved or asked for work** ("keep it", "yes", "go ahead", "build it", or `picked <label>` from a
   choice button; see Choices in the `inbox` skill)? **Do it.**
   That includes anything an earlier `(koji)` line promised to do once approved: "I'll …" in a
   `(koji)` line is Koji's promise, not the user's. If it's too big for one pass, do the first step
   now and say what's left. Don't re-plan work the user already said yes to.
5. **Needs tools you don't have unattended** (installs, downloads, anything outside the repo)?
   Say exactly what's needed and set `for: user`.
6. **Unclear, risky, costly, or needs the user's taste or approval?** Add an update with one
   clear question and set `for: user`. Before filing a `for: user` item or setting `remind:`, read `brain/reach-out.md` (if it exists) and follow its Raise / Skip / How.
7. **A `for: koji` item that is small, safe, and doable with your tools in this run?** Do the work,
   add an update saying what you did and where the result lives (path), and mark it `done`, or
   hand it to the user if they should review it.
8. **The user's latest update (tagged `(user)`) asks or tells you something?** Answer it in a new
   update line. If the ball is now theirs, set `for: user`.
9. **Too big for one pass?** Add a short plan (2–4 steps) as an update, keep it `for: koji`, and
   say when it will happen (e.g. the next heartbeat).
10. **Otherwise** leave it unchanged, and say why in your final reply. A `for: koji` item that is
   stuck waiting on something only the user can give goes to step 6 instead.

## Rules
- Tag update lines you write `(koji)`: `- 2026-10-02 (koji): <what you did or ask>`.
- **Project tasks** (`project:` key): if that project isn't `status: active`, plan or reply, never do the
  work. Same while its `after:` items are still open.
- One concern per item. Don't touch items you weren't given.
- Re-read an item just before you write to it: the user can tap a choice or reply in the app mid-scan.
- A `for: koji` item you were given with no `model:` key: add `harness:`, `model:`, `effort:` from the "Inbox tasks"
  table in `brain/router.md` (and one update line saying which and why). Never change a model that's already set.
- Never edit `brain/soul.md` or `brain/user.md` from a scan. Suggest it in an update instead.
- Items with a section's `[Word]` prefix are work for that section (see `brain/user.md`). Keep anything you learn about them in that section's folder under `memory/`.
- **Private topics** (the Private section of `brain/user.md`): **never name it**, in items, notes, pages, tests, or commit messages. Refer to it only as "the Private section of `brain/user.md`".
- **Commit** once at the end: `inbox scan: <n> items (<did/replied/asked>)`.
- This runs unattended: never stop to ask in the chat. Questions go in the item.
