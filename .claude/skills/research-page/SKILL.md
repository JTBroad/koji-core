---
name: research-page
description: >
  Koji's research pass: several search and read steps on one topic, and the result is always an
  interactive page in pages/ linked from a memory note. Use when the user says "research X", "look
  into X", "what's the deal with X", or hands Koji a question that needs sources. Never end in a
  chat-only dump. Triggers: research, look into, deep dive, sources, report, page.
---

# Research page

The output is a page and a note, not a chat reply. The chat reply is one paragraph with the
page path.

## Steps (in order)

1. **Plan 3–6 queries.** Write them to `work/research-<topic>.md`, one per line, with the
   question each one answers. Keep it short.
2. **Search.** Run `WebSearch` in `standard` mode for each query. Switch one query to `extended`
   only when standard comes back thin, off-target, or stale. Send the independent searches in one
   turn.
3. **Read the best 3–5 sources** with `WebFetch`. Note the URL and the date for each claim. A claim
   with no source and no date doesn't go in.
4. **State the limits first.** Before any ranking or verdict, write what the sources don't cover,
   what's old, and where they disagree (`memory/decision-grade-reports.md`).
5. **Write `pages/<topic>.html`.** Sections: the answer, the evidence, the limits, sources (linked,
   dated). Make it interactive where it helps (filters, a table you can sort). Use
   `.claude/skills/frontend-design/SKILL.md` for the look. Dark UI, unless `brain/user.md` says otherwise.
6. **Write `memory/<topic>.md`.** Three to six lines of findings, the page path, and the date. Link
   it from `memory/_index.md` under the right heading.
7. **Close the loop.** If this came from an inbox item, add an update line `(koji)` with the page path
   as `pages/<topic>.html` (the app links it), then mark the item `done`.

## Rules

- Model: see `brain/router.md`. Research is judgment work, so use the hard-thinking row.
- Cap the spend. Standard searches are cheap; each `extended` search is several times that. Note
  the number of searches in the page footer.
- Don't copy long quotes. Summarize, and link.
- Work for a section the user keeps separate goes to that section's folder under `memory/`, not
  `memory/` itself, and gets the section's `[Word]` prefix (see `brain/user.md`) on any inbox item.
- Never put private topics in the page, note, or commit message (see the Private section of
  `brain/user.md`).
