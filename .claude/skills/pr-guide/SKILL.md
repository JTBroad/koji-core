---
name: pr-guide
description: >
  Write a guided tour of a big pull request: stops in reading order, line notes, and "Look closely"
  callouts only where a human has a call to make. Use when the user says "guide this PR", "walk me through
  this pull request", "review guide", or hands over a PR number or URL to understand before reviewing.
  Output is an HTML page. Read-only on the repo under review.
---

# PR Guide

Koji's version of t3code's "Write guide" (their #18124). A big PR is hard to start reading. Review
bots flag bugs; the reader needs the **shape of the change** and the **few calls only they can make**.
Model: Sonnet 5.5 high; Opus for a security-sensitive or very large PR.

`guide.mjs` (in this folder) does the plumbing with `gh` (GitHub) or `az` plus `git` (Azure DevOps) and no model call.
You do the reading and writing.

## Steps
1. **Gather.** `node .claude/skills/pr-guide/guide.mjs gather <number|url> [-R owner/repo]`. For Azure DevOps
   pass the pull request URL (`https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<id>` or the
   `<org>.visualstudio.com` form); a bare number only works for GitHub.
   It writes `work/pr-guide/<owner>__<repo>-<n>/` with `meta.json`, `diff.patch`, `changed.json`
   and prints whether the PR is stacked. Done when it prints the dir.
2. **Read the change.** Read `meta.json` (title, body) and `diff.patch`. Need code outside the diff?
   `node .claude/skills/pr-guide/guide.mjs show <dir> <path>` prints a file at the PR head commit (never check the
   PR out into this repo). If the diff is bigger than you'd read in one go, hand a first pass to Haiku with
   `node app/ask.mjs --model haiku --read --pad work/pr-guide/<slug>/pad.md "<what to find>"`, but read the
   hot spots yourself. Done when you can say what the PR is for in two sentences.
3. **Write `guide.json`** in that dir (shape below). Order the stops the way a reader should meet the
   change: contracts and data model first, then logic, then wiring, then UI, tests last. Stack: this guide
   covers only this layer; point to the parent PR in prose, don't tour it.
4. **Render.** `node .claude/skills/pr-guide/guide.mjs render <dir>` checks the guide against the diff,
   then writes `pages/pr-guide-<slug>.html`. If the check lists problems, fix `guide.json` and rerun.
   Done when it prints `wrote <path>`.
5. **Reply** with the page path, the two-sentence purpose, and the "Look closely" items as a short list.

## guide.json
```json
{
  "summary": "Two or three sentences: what the PR does and why.",
  "stops": [{
    "title": "Short noun phrase",
    "summary": "What this stop is, what to hold in mind while reading it. Plain prose.",
    "excerpts": [{ "path": "src/a.ts", "start": 10, "end": 60 }, { "path": "old/gone.ts" }],
    "notes": [{ "path": "src/a.ts", "line": 12, "text": "Why this line matters." }],
    "lookClosely": [{ "path": "src/a.ts", "line": 40, "text": "The call the reviewer must make." }]
  }]
}
```
- `start`/`end` are **new-side line numbers**. Deleted, binary and rename-only files take no range.
- Every changed file lands in some stop, and every note sits on a line the diff shows. The check enforces both.
- `lookClosely` is rare and means a human decision: a contract change, a migration, a security boundary,
  a tradeoff the author chose. Zero is a fine answer. Never use it for style or for bugs a bot would flag.
- Notes explain *why*, not *what*; skip any line the code already says.

## Azure DevOps
`az repos pr` gives metadata but no patch, so `gather` keeps a blob-less bare clone in `work/pr-guide/_git/<slug>.git`
(commits fetched by SHA, so merged PRs work) and diffs `target...source` there. Needs `az login` with the
`azure-devops` extension (`az extension add -n azure-devops`); git auth uses an `az` token, else your normal git
credentials. Read-only: nothing is checked out or pushed. Delete `work/pr-guide/_git/` when done; it's scratch.
Tested end to end against a local repo with a stubbed `az`; not yet against a live Azure DevOps org.

## Where output goes
- Personal or open-source PRs: `pages/` (the default).
- PRs that belong to a memory section (work PRs usually do): pass `--out memory/<section>/pr-guides/<slug>.html`, using the
  section named in `brain/user.md`. If you can't tell which section it belongs to, ask.
- `work/pr-guide/` is scratch and gitignored. Delete the dir when the page is done.
