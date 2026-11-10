---
title: Memory should be an inspectable promotion loop, not a pile of stored facts
tags: [memory, agent-design]
created: 2026-05-06
updated: 2026-09-29
---

Good agent memory is a loop the user can watch: **observe → triage → promote → link →
recall → change behavior → audit**. Every step leaves a readable trace, so the user can
see what changed and why.

In v2 the loop maps onto plain files: `daily.md` is working memory, notes are durable
commitments, `_index.md` and body links are how things get found, and git commits are the
audit trail. If a memory changes how Koji acts, say so in the note itself.

Two lessons from v1:
- **Recently edited ≠ recently relevant.** A note touched for a small link fix isn't
  fresher in meaning. Choose what to recall by relevance to the task, not file dates.
- **An empty search is a claim about the memory system.** If a search finds nothing but a
  fallback search does, surface that gap instead of quietly trusting the silence.

Related: [[memory-changes-need-lifecycle-gates]] covers how a capture earns its way into a
note; [[strengthen-handoffs-before-infrastructure]] covers where to improve the loop first.
