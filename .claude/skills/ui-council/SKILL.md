---
name: ui-council
description: >
  Score a UI with a council of model judges and iterate: screenshot the real screen, several judges score it
  against reference shots, fix the lowest category, re-score. Use when the user wants a screen, page, or app
  polished "until it's good", asks to score or compare a design, or says "ui council" / "design council".
---

# UI council

t3code's redesign method (PR #24865), first used on Koji's own chat screen (43 → 72.5 in 13 rounds).
Judges look at screenshots of the real thing, never the code. The score is a guide, not the goal: the user's eye wins.

## Steps

1. **Brief and references.** Write `<project>/brief.md`: the design rules to aim for, with real values (radii, colors,
   type sizes) and where they came from. Collect 3–5 reference screenshots of the bar to beat (another app, a redesign
   we admire) in `downloads/<project>/refs/`. Done when every rule in the brief points at a reference or a source.
2. **Owner calls.** Ask the user up front which things stay as they are (accent color, font, canvas). They go in
   the prompt so judges don't dock them. Add to the list whenever the user makes a call.
3. **Screenshot rig.** A script that shoots the screen in the states that matter (empty, full, busy, error) at phone
   width (390 px) and desktop, dark mode first. Never shoot the live app: use a scratch instance
   (`memory/test-app-changes-on-a-scratch-instance.md`). Example to copy: `.claude/skills/flatpack/shot.mjs` (a page in `pages/`). For an app
   screen, seed the data and fake the busy state; an earlier council project in `projects/` has a `shoot.mjs` if one exists.
   Shots go to `downloads/<project>/shots/round-<n>/`. Done when one command re-shoots every state.
4. **Prompt.** Fill in `prompt-template.md` (same folder) as `<project>/council-prompt.md`, with `round-N` in the
   paths. Keep the exact answer format: the script parses it.
5. **Round 0.** Score before changing anything:
   ```sh
   sed 's/round-N/round-0/g' <project>/council-prompt.md > work/<project>-prompt.md
   node .claude/skills/ui-council/council.mjs --prompt work/<project>-prompt.md --out work/<project>/round-0
   ```
   Judges default to `opus:high,sonnet:high`; `--judges` changes them. Put the table on
   a page (`pages/<project>.html`) with the shots, and keep one row per round.
6. **Loop, one round per heartbeat.** File the rounds as a `for: koji` inbox task with `project: <project>`, since a chat turn stops at 30 minutes and a beat has no such limit. From a chat, do steps 1–5 at most, and run the council in the background.
   Each round: read last round's complaints first, so a fix doesn't undo an earlier ask (it has happened,
   twice in one project). Then fix the lowest category (or the fix most judges named), one commit per round, re-shoot, re-score,
   add the row. Stop at the first of: average total 90+, the gain is smaller than the judges' spread twice in a row,
   or the top asks need an owner call. When stopping, file one `for: user` item: before/after at the top of the page,
   and a phone check.

## What we learned
- **Scores are noisy.** One judge moved 4+ points on near-identical shots, and Sonnet gave the same shots
  78, then 70. Treat a change smaller than the spread as no change, and compare what judges name, not just totals:
  a hold can hide a real gain.
- **Same-family judges agree with each other.** t3code used four vendors (Claude, GPT, Gemini, Muse). When Codex or
  another harness is on, add a judge from it before adding another Claude.
- **A judge the account can't call** fails its run, and the script leaves it out of the average.
- **Cost:** about $1–2 a round for two judges at high (API prices; on a subscription it counts against the usage window).
- **Tell judges what's fake.** Seeded data and faked busy states get docked as bugs unless the prompt's Context line says so.
- **Owner calls move the score most.** Judges stalled near 58 until the owner's taste calls (accent color, background)
  went into the prompt; then 64 → 70. Ask for them before round 1.
- **Shoot the new build.** `shoot.mjs` serves `app/dist`. Inside an app job `up.mjs` defers the rebuild, so build with
  `astro build --outDir dist-next` and shoot with `DIST=app/dist-next`, or you score the old app.
- **CSS:** rules in `global.css`'s `@layer base` lose to utility classes like `py-5`. Use a CSS var plus a utility.
- **CDP:** in `shoot.mjs`, `send()` resolves to the CDP `result`, so a `Runtime.evaluate` value is `r.result.value`.
- **Judges misread busy shots.** Sonnet docked rows that were already there; weight Opus on timeline calls.
