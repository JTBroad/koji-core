---
name: migrate-v1
description: >
  Bring an older (v1) agent's data into this instance, one phase per run: inventory,
  identity, memory, reports, backlog. Read-only on the v1 side; curate, don't dump.
  Use when an inbox item says "Bring in data from v1" (filed at onboarding), or the user
  says "migrate from v1", "import my old Koji", "bring in my v1 data". Model: Sonnet 5.5, high.
---

# Migrate from v1

The v1 folder path is in the inbox item "Bring in data from v1". That item is the checklist:
each run does **the next unchecked phase**, ticks it, adds an update line, and commits. Small
runs fit the app's time and cost limits, and every step is one commit the user can read or revert.
Koji's own v1 → v2 migration (`MIGRATION.md` in Koji's repo, if present) is a worked example.

## Rules
1. **v1 is read-only.** Read and copy. Never move, edit, or delete anything there.
2. **Curate, don't dump.** Every item gets a verdict: **Bring**, **Rewrite**, **Condense**, or **Leave**.
   Old logs, done tasks, chat dumps, builds, media, and v1 plumbing usually get Leave.
3. **No secrets.** `.env`, tokens, keys, auth files, and credentials never come over.
4. **One phase = one commit**, message `migrate-v1: <phase>`.
5. **Fit this instance's purpose.** Read `brain/soul.md` (especially "This Instance"). A work agent
   brings work knowledge; a personal agent brings personal knowledge. When unsure whether
   something belongs, ask in the item instead of guessing.
6. **Private stays private.** Anything the user marked private in v1 moves only into `brain/user.md`'s
   Private section, and is never named anywhere else.
7. Unattended run (from the app): don't ask in chat. Questions go in the item; hand it to the user
   (`for: user`) when you need an answer before the next phase.

## Phases
Add this checklist to the item on the first run, then work down it:

```markdown
## Checklist
- [ ] 1. Inventory: list what v1 has, with a verdict and destination for each
- [ ] 2. Identity: v1 soul / user profile / voice → brain/ (merge into what's here)
- [ ] 3. Memory: condense v1 notes into memory/ notes plus memory/_index.md
- [ ] 4. Reports and pages: bring the keepers to pages/ (HTML) or memory/
- [ ] 5. Backlog: live to-dos → inbox/; ideas → GOALS.md
- [ ] 6. Wrap-up: summary for the user; mark the item done
```

1. **Inventory.** List the v1 folder (top two levels, plus sizes). Write a table into the item:
   `v1 item | size | verdict | goes to`. Hand the item to the user if any verdict is "your call";
   otherwise keep going next run. Don't copy anything yet.
2. **Identity.** Typical sources: a soul or persona file, a user profile, a writing-voice file.
   - `brain/soul.md`: keep this instance's soul. Only bring over v1 traits the user clearly valued
     and that aren't already here. Never remove the "This Instance" section.
   - `brain/user.md`: rewrite from the v1 profile, refreshed and condensed. Mark anything old
     and unverified **(confirm)**.
   - `brain/voice.md`: condense how the user writes and what their signals mean.
3. **Memory.** Follow the `memory` skill's note format. Bucket the v1 notes (keep / condense / leave),
   aim for a few strong notes rather than many, cite the v1 source in each note's `from:`,
   fix every `[[link]]`, and rewrite `memory/_index.md`. Big sets can take more than one run:
   tick the box only when the phase is done, and note progress in the update line.
4. **Reports and pages.** Keepers go to `pages/` (a simple HTML page) or a memory note that links
   the idea. Leave stale or superseded ones.
5. **Backlog.** Only items that are still live become inbox items (`from: migrate-v1`). Ideas
   go to `GOALS.md` under Later Ideas.
6. **Wrap-up.** Add a short summary to the item: what came over, what was left and why, and
   what's worth a look. Add a line to the `GOALS.md` log. Mark the item `done`.
