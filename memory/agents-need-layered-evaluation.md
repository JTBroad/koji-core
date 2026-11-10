---
title: Agent changes need layered evaluation, not a single judge score
tags: [evals, self-improvement, agent-design]
created: 2026-05-05
updated: 2026-10-10
---

To tell whether a change to Koji (a skill, prompt, or model) is actually better, compare
baseline vs. candidate on the same small task set, in layers:

1. **Deterministic checks first**: tests pass, no unrelated files touched, rules followed.
2. **Trace review second**: the path matters, not only the final answer.
3. **LLM-as-judge third**: only for the subjective parts, with a rubric and blinded labels.
4. **Human review** for close calls or high-impact changes.

Run more than once, because outputs vary. Record the inputs (model, instructions, tools), or
the score means nothing. Every real failure or user correction becomes a regression case.

The promotion rule is to keep a candidate only if it gets more work accepted with **no new
trust withdrawals**. A variant that wins a demo but fails a gate doesn't ship. A rejected
candidate with a clear reason is as valuable as a win, because it proves the process is honest.

Start as a thin slice: one comparison, one smoke task, one decision receipt. Not a platform.

Related: [[important-things-resist-measurement]].
