---
title: Subagents share one workpad file; the script appends, the model only reads
tags: [agents, context, haiku, cost]
created: 2026-10-08
updated: 2026-10-08
---

The user's pattern: put shared context in one markdown file. Subagents build on it, and the
parent checks back later and continues. It keeps the parent's context small, because raw files
are read by cheap subagents and only their findings land in the pad.

How Koji does it: `node app/ask.mjs --model haiku --read --pad work/<task>.md "…"`.
- **The model never edits the pad.** The pad goes in with the task, and `ask.mjs` appends the answer
  in a single write under a `## time · model effort · task` heading. Parallel subagents can't clobber
  each other, Haiku needs no write access, and the parent can see who wrote what.
- **The parent owns the Summary** at the top and keeps it short. Otherwise the pad grows until every
  subagent pays to re-read it (over ~100K tokens, Haiku costs 5x; `ask.mjs` warns past 300 KB).
- **Pads are scratch** (`work/`, gitignored). Distill the result into a note or the inbox item. The app deletes
  a pad when its item (`work/<item-slug>.md`) is done, or after 14 days untouched.
- **Where it's wired in (2026-10-08):** an `AGENTS.md` rule for every chat and session (past ~3 files of
  reading, delegate), and the heartbeat (each item's pad is read first and its Summary rewritten last).
  Every ask is logged as job `ask` in `state/runs.jsonl` and counts toward the monthly cap.

**Downsides to watch:** a summary can miss details, so the parent reads what it will edit itself.
Each ask is a cold start (seconds), so small lookups aren't worth it. A stale pad misleads, so the
Summary must stay current. It's not used for the gate or the scan, which have nothing to read.

Why it matters: in one measured week, Opus chats averaged 5.6M cache-read tokens per message, from re-reading
long contexts. Handing reading to Haiku through a pad is the main lever. See [[which-haiku-to-target]]
for model and effort, and [[writing-prompts-for-haiku]] for wording subagent tasks.
