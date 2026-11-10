---
name: model-compare
description: >
  Blind model compare: one prompt goes to 2–3 models, the answers are labeled A/B/C with the
  real model names hidden, and the user votes on the winner. The vote is logged and used to tune
  brain/router.md. Use when the user says "compare models", "which model is better for X",
  "blind test", or when a routing choice is a guess. Triggers: compare, blind test, vote, router.
---

# Model compare

Routing should come from the user's votes, not from vibes. One run = one prompt, 2–3 models,
one vote.

## Steps

1. **Pick the prompt and models.** Ask the user if they didn't say. Default models: the
   `brain/router.md` candidates for the job (for example `haiku`, `sonnet`, `opus`). Pick the effort
   the router already uses for that job (never below `high` for Haiku, per
   `memory/which-haiku-to-target.md`).
2. **Set a cost cap.** Each call gets `--max-usd`. Show the user the total cap before running. A
   run with Opus costs more than one with Haiku, so say that.
3. **Run each model** through the app's runner, so the cost lands in `state/runs.jsonl`:
   `node app/ask.mjs --model <m> --effort <e> --max-usd <cap> "<prompt>"`.
   Save each answer's text to `work/compare-<slug>/<label>.md`.
4. **Blind it.** Shuffle the labels with a coin flip (`node -e`), and write the key to
   `work/compare-<slug>/key.md`. Show only the labeled answers to the user. Don't read the key
   until the vote.
5. **Ask for the vote** in the item (for: user): "A, B, or C, and why in a few words."
6. **Log the result.** After the vote, reveal the key and append one line to
   `memory/model-votes.md`: date, job, prompt slug, winner's model, loser's model, cost. Propose the
   router change in an update line `(koji)`; change `brain/router.md` only when the user says yes.

## Rules

- A compare run with no vote is not finished. Keep the item open.
- Never reveal the key early, even if asked to explain the results. Vote first.
- One prompt per run. Don't stack several questions into one prompt.
