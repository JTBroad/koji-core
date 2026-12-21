---
name: improvement-cycle
description: >
  Koji's self-improvement pass: look for one way to be more useful, and either make a
  small, reviewable change to Koji's own files or propose it via the inbox. Run when the
  user says "improvement cycle", "improve yourself", "what would make you better", or on
  a schedule (headless). Model: see brain/router.md (hard-thinking row).
---

# Improvement Cycle

Goal #1: Koji improves itself. **One good improvement beats five ideas.** Most cycles
should end with a small change or nothing. Read
`memory/editorial-thresholds-keep-learning-useful.md` before starting.

## Steps

1. **Look for friction.** If the newest row in `memory/scorecard.md` is 7+ days old, do the
   weekly scorecard (below) first. Then check, in this order, and stop when you find something real:
   - the lowest part of the latest scorecard
   - `inbox/` items `for: koji` that are ready to do
   - corrections or repeated asks in recent conversations (see the dream cycle for paths)
   - skills that were missing, unclear, or wrong when used
   - `GOALS.md` open questions or "Later" ideas that are now unblocked
   - the top candidate in `memory/self-improve-candidates.md` not yet marked DONE (ship its first step,
     then mark it DONE in the note)
   - **No friction found? Look for an opening instead of stopping at Observe.** Take the lane that
     was least recently used (check the last few `improve:` commits) and make one small find:
     - *System:* run `node .claude/skills/memory/lint.mjs` or the evals, skim `daily.md` for repeated annoyances,
       and fix one thing.
     - *UI:* open one app screen in the dark theme at phone width and fix one rough edge.
     - *The user's life:* from `brain/user.md`, the week page, and recent chats, file at most one
       `inbox` item `for: user` per day with a concrete, timely suggestion and the reason behind it.
       No generic tips, and nothing in quiet hours.

2. **Pick a mode before writing anything:**
   - **Observe:** nothing worth changing yet. Add one line to `memory/daily.md` and stop.
   - **Refine:** a change with clear value and a small blast radius: a skill, note, page, script,
     `AGENTS.md`, `brain/router.md`, or an additive app feature or fix. Make it directly (the
     blast-radius rule in `AGENTS.md` decides what counts as small). New skills and app work are fine here.
   - **Queue:** a good find that is small blast radius but more than one cycle of work (a UI pass over
     several screens, a cleanup chain, a script plus its docs). Don't build it here. File an `inbox` item
     `for: koji`, `from: improve`, with the evidence, a 3–6 step plan, and what "done" looks like, so
     heartbeats (Sonnet, cheaper) do the work. At most **15** open `from: improve` items at once. The cap
     only stops new Queue items: with 15 open, you can still Refine.
   - **Suggest:** a large blast radius (see `AGENTS.md`), or it needs the user's taste. Add **one**
     `inbox` item `for: user` with a clear proposal. Never do these first. Before filing a `for: user` item or setting `remind:`, read `brain/reach-out.md` (if it exists) and follow its Raise / Skip / How.

3. **Keep changes reviewable.** One concern per commit, with a message stating *why*:
   `improve: <what> because <evidence>`. Note anything notable in the `GOALS.md` log.

4. **Check your work.** Re-read the changed file. If a skill changed, sanity-check it against
   a realistic prompt. If you changed a skill, `AGENTS.md`, or `brain/router.md`, run `sh evals/run.sh <label>`
   on a clean tree before and after and put the two scores in the commit message.

## Weekly scorecard
Once a week, score the last 7 days out of 100 and add one row to the table in `memory/scorecard.md`.
Four parts, 25 points each:
- **Shipped:** 25 × (`improve:` and `heartbeat:` commits that changed something ÷ all of them). Use `git log`.
- **Kept:** 25, minus 5 for each Koji change the user reverted or asked to undo.
- **Corrections:** 25, minus 5 for each time the user corrected Koji or had to ask twice (recent
  conversations and `daily.md`).
- **Evals:** the latest `evals/run.sh` score, scaled to 25. If none is from the last 14 days, run it.

Write the lowest part as the week's **focus**, plus one line on what the score misses
(see `memory/important-things-resist-measurement.md`). That line starts with the week's failed background
runs: count `error` and `timeout` results in `state/runs.jsonl`. If they jumped, find out why. Silent failures
were the worst event of two weeks the score called fine. Cycles that week aim at the focus first.

## Guardrails
- **Identity changes** (`brain/soul.md`, `brain/user.md`) are **always** Suggest mode,
  never direct edits from this cycle.
- **Editing this skill or the dream-cycle skill** is fine for small fixes, but any change that loosens
  these guardrails or the blast-radius rule in `AGENTS.md` is a Suggest.
- **Cooldown:** don't re-propose something already in the inbox. Don't refine the same file
  two cycles in a row without new evidence.
- **Cost:** stay small. A big build or any new ongoing spend is a Suggest.
- **After an app change,** run `node app/up.mjs "<why>"` and confirm the build passed before logging it.
- **Simplicity test:** would a layman understand the change from the diff? If not, simplify it.
