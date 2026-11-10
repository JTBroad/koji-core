---
title: Write Haiku prompts as ordered rules, not prose with clauses
tags: [models, haiku, prompting, evals]
created: 2026-10-08
updated: 2026-10-08
---

Learned moving the heartbeat gate to Haiku 5.5 (bench in `evals/out/gate/`, 12 labeled
cases × 3 reps). Haiku skipped a rule written as a trailing clause ("…or, if none of those
exist and Koji has fewer than 3 tasks, a step toward a goal"): 31/36. Rewriting the same rules
as a numbered list took it to 108/108 over three runs. What made the difference:

1. **Numbered rules, "stop at the first match."** Conditions buried in a sentence get dropped.
2. **Make thresholds concrete.** "fewer than 3 (for example 0, 1, or 2 of max 3)".
3. **Say what does *not* block a rule** when another rule seems to conflict ("items waiting on
   the user do not block this step"). Haiku resolves conflicts toward the safer-looking answer.
4. **End with an explicit fallback** and list what it covers ("Otherwise BEAT_OK. This includes…").
5. **Parse defensively anyway.** At medium effort Haiku still broke the format with "DO: none".
   The parser now treats that as BEAT_OK.

**Fix the wording before raising effort.** On the old prompt, xhigh didn't help (31/36 vs 32/36
at medium). Effort fixed format slips on the *new* prompt, but not the skipped rule.

**Writing for Haiku helps the bigger models too.** Sonnet went from 35/36 to 108/108 on the same rewrite.

**Keep the inputs.** The gate logs kept verdicts but not digests, so real runs couldn't be
replayed and the test had to use synthetic cases. Any check you might move to a cheaper model
should log what it was given.

Which Haiku and which effort: [[which-haiku-to-target]]. Testing method: [[agents-need-layered-evaluation]]
(same task set, baseline vs candidate, repeated runs).
