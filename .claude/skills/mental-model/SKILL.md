---
name: mental-model
description: >
  Build the user's mental model of a library, package, codebase area, or concept: the map (core pieces and
  how they connect), one real flow traced through the code, why it's shaped that way, and quick check
  questions. Output is a page that grows each time. Use when the user says "help me understand X",
  "wrap my head around", "how does X work", "I'm lost in X", "get me up to speed on", or is stuck because
  they lack intuition for code they work in.
---

# Mental model

Even an experienced engineer is new to parts of a big codebase, and AI answers alone don't give
intuition. An answer solves one question; a **map** makes the next ten easy. This skill builds the map.
Model: Sonnet 5.5 high; Opus for a large or subtle area.

Leading words: **map** (the few pieces and how they connect), **spine** (the one flow everything hangs
on), **pressure** (the constraint that made the code look this way; this is where intuition comes from).

## Steps

1. **Anchor.** Get two things: the area, and the task the user is trying to do right now. The task decides
   which part of the map matters, so the map serves today's work. If either is missing, ask one question
   that covers both. Then check for an earlier map: `grep -ril "<area>" memory pages`. If one exists, read its
   "Known" list and build the next layer instead of repeating it. Done when you can say the area and the task
   in one line each.

2. **Get the real source.** Teach from the code, never from memory: libraries drift and your training is
   stale. In order of preference: a local repo path the user gives; a public repo shallow-cloned to
   `downloads/repos/<name>` (`git clone --depth 1 <url> downloads/repos/<name>`); code the user pastes. Record the commit (`git -C <repo> rev-parse --short HEAD`)
   and the package version. Done when you have a readable copy and its commit.

3. **Find the spine.** Locate the entry points, the 5–7 core types or concepts, and the one flow the user's
   task runs through. Big area? Hand the sweep to Haiku (it only reads inside the Koji folder, so clone there first):
   `node app/ask.mjs --model haiku --read --pad work/mental-model/<slug>.md "In downloads/repos/<name>/<path>: list entry points, core types with file:line, and the call path for <flow>"`.
   Then open the spine files yourself. Done when you can trace the flow start to end, with a `file:line` at each hop.

4. **Find the pressure.** For each core piece, ask why it's built this way: performance, a backend/frontend
   split, an old API kept for compatibility, a domain rule. Look at doc comments, READMEs, design docs, and
   `git log -L` or blame on the strange parts. Also collect what a senior on the team would know: naming
   conventions, the usual traps, which APIs are deprecated, where bugs tend to live, and **misleading names**
   (a name that points the wrong way, two names for one thing, one name for two things). People new to code
   follow misleading cues, so naming them saves the most time. Finally, find who owns the area
   (`CODEOWNERS`, `git shortlog -sn -- <path>`) and write 2–3 questions only a teammate can answer: history,
   plans, unwritten rules. Done when every core piece has a "why" or is marked *not sure*, and the teammate
   questions are written.

5. **Write the page.** Copy `template.html` (in this folder) and fill every section. Rules:
   - 5–7 concepts. More is a list, not a map. Cut to what the task needs and park the rest in "Next layer".
   - Every claim about code carries a `file:line`. A guess is labeled *not sure*. Wrong confidence ruins trust in the whole map.
   - Concrete before abstract: in each card, the code a user would actually see comes first, then the idea.
   - An analogy only when it really fits the shape. A forced one teaches the wrong thing.
   - Check questions ask the user to *predict* ("where would X live?", "what breaks if Y?"), not recite.
     Answers sit in `<details>`.
   - Short excerpts only (under ~15 lines each). The page points into the code; it doesn't copy it.
   - In the trace, hide the "why" of the 2 most important hops in a `<details>`, so the user explains them to
     themselves first. Self-explanation beats reading, most of all for someone new to the material.
   - "For your task" ends with one **learn by doing** step: a small real decision in their task (error
     handling, a data shape, where a piece should live) for them to write. Give the context, what to write,
     and what to weigh. Routine code isn't worth it; pick the piece that teaches the map.

   Also write the trace as a VS Code CodeTour file next to the page (same name, `.tour`), so the user can step
   through it at the real lines in their editor:
   `{"$schema":"https://aka.ms/codetour-schema","title":"<area>: <flow>","ref":"<commit>","steps":[{"file":"<path from repo root>","line":42,"description":"<markdown: what happens, why>"}]}`.
   One step per trace hop, plus a first step on the entry file that says what the tour covers.
   The user opens it with *CodeTour: Open Tour File* (Microsoft's CodeTour extension).

   Where it goes: work topics (the work section in `brain/user.md`) to `memory/<section>/maps/<slug>.html`;
   everything else to `pages/mental-model-<slug>.html`. Done when no `{{` placeholder is left
   (`grep -c "{{" <page>` prints 0), every `file:line` you cite exists, and the `.tour` parses as JSON.

6. **Remember.** Write or update one note (memory skill format) next to the page: title is the core idea in
   one sentence, body is the "Known" list (what this map covered), the open questions, and the page path.
   Add it to `memory/_index.md`. Commit the page and note by path. Done when the commit lands.

7. **Reply.** The page and `.tour` paths, the area in two sentences, and the one check question you'd start
   with. Offer a **Socratic teach-back**: the user explains the flow back in a few sentences, and for each gap
   you ask one guiding question that points at the right file or concept, instead of giving the answer. Give
   the answer only after two misses. (Guided questions taught about twice as much as free explaining in one
   tutoring study; see `pages/codebase-understanding-tools.html`.) Also offer a spaced review: if they say yes,
   file an inbox item with `remind:` 3 days out holding 2 of the check questions.

## Quick mode

The user is mid-task and says "quick" or just needs the map to keep moving: skip the page. In chat give the
map in 5 lines (pieces and how they connect), the spine as `file:line` hops, and one trap. Still from real
code. Still append the area and what was covered to `memory/daily.md` so a later full map builds on it.

## Using it with other AIs

`prompts.md` (in this folder) has prompts that make any AI (one in another harness included) teach the map instead
of handing over code. Point the user there when they're working in a harness where this skill isn't loaded.

## Every harness
Plain skill: Claude Code, Copilot CLI, pi and Codex read it the same way. The Haiku sweep in step 3 runs
only where `app/ask.mjs` works (Claude Code today); elsewhere, read the spine yourself and keep it small.
