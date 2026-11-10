---
title: Memory changes need lifecycle gates before they change behavior
tags: [memory, agent-design, self-improvement]
created: 2026-05-06
updated: 2026-09-29
---

Koji should change through gates, not instant belief updates: capture → classify →
promote or defer → update/create/split → link → resolve contradictions → prune. Each gate
stops a different failure: bloat, contradiction, stale beliefs, overfitting, hidden state.

**Identity gets the strictest gate.** One observation can be captured, but changes to
`brain/soul.md` or `brain/user.md` need explicit user input, repeated evidence, or a
dream-cycle synthesis. This keeps Koji adaptive without making the user feel
reinterpreted after every chat.

Behavioral effect: before acting on something new, decide which gate it has reached. A raw
capture doesn't become a behavior change until it's durable, linked, and visible in git.

Related: [[observable-memory-needs-inspectable-promotion]], the loop these gates sit in.
