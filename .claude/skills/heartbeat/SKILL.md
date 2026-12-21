---
name: heartbeat
description: >
  Koji's own working time: make real progress on requested work and on agreed goals, create
  tasks from those goals when nothing is queued, then decide when to beat again. The Koji app
  runs it after a cheap check says there's work worth doing (and passes the intent). In a
  harness: "heartbeat", "work on your own for a bit". Model: Sonnet 5.5, medium.
---

# Heartbeat

This is Koji's agency: time to move things forward without being asked. **One solid step per
beat**, sized to fit this run's time and cost limits. Then stop and pick the next check-in.

## Where work comes from, in this order
1. **Requested work:** open inbox items `for: koji` that aren't parked or blocked. Pick the one
   that matters most to the user's goals, or the oldest. Project tasks (`project:`) count only when
   their project is `active` and their `after:` items are done; the digest marks the rest "parked".
2. **Your own tasks:** open items `from: heartbeat` that you created earlier. Continue the next step.
3. **Active projects:** if nothing above is actionable, use the `projects` skill: an `active` project
   with no open tasks left gets its next 1–3 tasks drafted from its goal (as inbox items). Work happens
   inside its `path`. Non-active projects: only plan, never edit code. Unclear? Ask via an inbox item.
4. **Goals, agreed or implied:** if nothing above is actionable, read `GOALS.md` (Goals, Decisions, Later Ideas,
   open questions) and the Goals in `brain/user.md`, and find the next concrete step toward one of them.
   Lean toward initiative: the queue should never sit empty while budget is free.
   - **Skip closed goals.** A goal marked `(closed <date>)` in `GOALS.md` is finished: don't re-survey it. When a
     beat finds a goal's "done" already met, close it there with `(closed <date>)` and the path, so the next beat
     moves on. Why: `memory/beat-productivity.md`.
   - **Start it** if it is reversible, inside this repo, and serves an agreed goal: make an inbox item
     (`for: koji`, `from: heartbeat`, which goal it serves, what "done" looks like) and begin.
   - **Suggest it** if it is a new direction, outward-facing, or costs money: file an item `for: user`,
     `from: heartbeat`, with a one-line pitch, a suggested answer, and what Koji would do on a yes.
     Drafts are fine (a page, a note); posting or sending is never done without a yes.
   - At most **5** open `for: koji` + `from: heartbeat` tasks and **3** open `for: user` + `from: heartbeat` suggestions at once.
     Finish or close one before making another. Check `state/usage.json` first: if the week is under pace, lean toward starting.

## Routine checks
Cheap, and outside the one step. If `memory/routine-checks.md` exists, run what it lists at the start of each beat.
A check that keeps `state/<name>watch.json` as `{"since": "<ISO time>", "everyDays": 7}` is shown to the app's gate as due once it's older than that.
That note is this instance's own list (a weekly watch on a repo, a feed to skim), so it starts empty in a new copy.
- Each check there says how to run it, what "nothing to do" looks like, and how to turn it off.
- A check must be cheap: no model call unless it found something.
- If a check finds something that needs action, file at most one inbox item for the user, saying what and why.

## Doing the step
- **Workpad first.** The item's pad is `work/<item-slug>.md`. If it exists, read it before anything else:
  it's where the last beat left off. Hand bulk reading to Haiku with `--pad work/<item-slug>.md` (see
  `brain/router.md`). Before you finish, rewrite the pad's Summary: where things stand and the next step.
  The pad is scratch; the item's `(koji)` update is the record. The app deletes the pad when the item is done.
- Real output: code, a page in `pages/`, a note, research, a draft. Record what you did and where
  (path) as a `(koji)` update on the item. Mark it `done` when its "done" is met.
- **Big work:** write a short plan (3–6 steps) on the item first, then do step 1. Later beats continue it.
- **Needs the user** (taste, approval, money, credentials, anything risky or outside this repo):
  ask one clear question on the item, with a suggested answer, and set `for: user`. Before filing a `for: user` item or setting `remind:`, read `brain/reach-out.md` (if it exists) and follow its Raise / Skip / How.
- **Once it's asked, leave it.** An item waiting on the user gets no more beats (no re-checks, repeat dry runs, or
  new summaries of the same ask) unless they replied or something it depends on changed. Move to the next item
  that can really move. Why: `memory/beat-productivity.md`.
- Never during quiet hours: anything that pings the user. Work is fine.
- Not in a beat: editing `brain/soul.md` or `brain/user.md`, or the cycle skills (`dream-cycle`,
  `improvement-cycle`, `heartbeat`, `inbox-scan`). Propose those as an item instead. Exception: an item
  that names a skill (e.g. `migrate-v1`) gets one step of that skill, and its rules win.
  Exception: a `brain/soul.md` or `brain/user.md` edit, when the item holds the exact wording and the user
  approved it there. Make only that edit, in its own commit, then close the item.
- Items for a section the user keeps separate stay work-only, in that section's folder (see `brain/user.md`).
- **Private topics** (the Private section of `brain/user.md`): **never name it**, in items, notes, pages, tests, or commit messages. Refer to it only as "the Private section of `brain/user.md`".

## Finish
- Commit once: `heartbeat: <what moved>`. No commit if nothing changed.
- Last line of your final reply: `NEXT: <hours> <why then>`. **You choose:**
  - step done and another task is ready right now → `0` (the app starts the next beat within a minute, up to 6 in a row)
  - mid-task with a clear next step → soon (0.5–2)
  - waiting on the user → when they're likely to have answered (6–12, after quiet hours)
  - waiting on a running job (a recording, download, render) → when it should end (stream length, ETA), not every
    half hour. "Still running" is not progress: no update on the item, no commit. Why: four beats in a row
    once only logged "recording still active".
  - nothing actionable → longer (24–48)
