---
title: Target Haiku 5.5 at high or above; xhigh for judgment, never max
tags: [models, haiku, cost, router]
created: 2026-10-08
updated: 2026-10-08
---

**Target `claude-haiku-5-5`.** It replaced Haiku 4.5 everywhere in Koji on 2026-10-08 (`brain/router.md`).
It's 10x cheaper than 4.5 ($0.10 / $0.50 per M tokens vs $1 / $5), has a 1M-token context
(4.5 had 200K), and supports effort (4.5 didn't). Use 4.5 only where a harness doesn't offer 5.5 yet.

**Always set effort, and never below high.** That is the rule. Haiku 5.5 defaults to medium,
unlike Sonnet's high, so an unset effort lands on a level we don't use. Gate bench results
(108 calls per setting, ordered-rule prompt):

| Effort | Score | $ / check | Use for |
| --- | --- | --- | --- |
| medium | 101/108 | 0.0006 | not used: format slips ("DO: none") and one missed DO |
| high | not benched | (between) | the default for Haiku jobs |
| xhigh | 108/108 | 0.0010 | small judgment calls where a wrong answer costs a run |
| max | 108/108 | 0.0034 | nothing yet: same score, ~5x xhigh's tokens |

Sonnet 5.5 low also scored 108/108, at 10x the price. Low and medium are off the table.

**Agentic jobs (tools, writes) need xhigh.** Replaying 15 real inbox scans, blind-judged by Opus:
Haiku high 69.9 vs Sonnet 83.9 (it silently skipped items). Haiku xhigh with the skill rewritten as
ordered rules scored 84.8 vs Sonnet medium's 86.7, at about a quarter of the cost. The scan runs on it now.

**Watch for:**
- Prompts over 100K tokens cost 5x more ($0.50 / $2.50). Chunk big reads.
- There's no server-side refusal fallback. A caller should re-route a refusal to Sonnet.
- Judge cost per finished task. If the orchestrator has to re-read Haiku's sources to trust
  the output, the savings are gone. Haiku pays off when its output is cheap to check.

How to word prompts for it: [[writing-prompts-for-haiku]].
