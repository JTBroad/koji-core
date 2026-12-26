---
name: projects
description: >
  Koji's project registry: projects/_index.md plus one projects/<name>/project.md each,
  with a status, a path to the real code, and a goal. Tasks are inbox items tagged
  project: <name>, ordered by after:. Use when the user mentions a project, says "add a
  project", "what's next on X", "break this into tasks", or when heartbeat looks for the
  next task. Triggers: project, tasks, timeline, desk.
---

# Projects

Pointers, not copies. Real code stays where it lives (or under the optional gitignored `desk/`).

## `projects/<name>/project.md`
```markdown
---
name: koji-app
status: planning     # planning | active | paused | done
path: C:/code/my-app       # or desk/<name>
---
Goal in a sentence or two.
```

## `projects/<name>/brief.md` (optional)
The project's current state in under 60 lines: where it stands, decisions, open questions. Read it first whenever
you work on the project, in any harness. Update it when something is decided or changes, and commit it by path.
In the app, chats can be filed under a project (`project` in `state/chats.json`), and each project can have one
**main thread** (`main: true`): a rolling chat that starts each fresh session from this brief. It rolls over between
turns when the context is about 75% full, or after a 6-hour break with a big context. Other harnesses: just read and keep the brief.

**Check the brief before you trust it.** When the code has its own git repo, list what shipped after the brief was last changed:
`git -C <path> log --oneline --since="$(git log -1 --format=%cI -- projects/<name>/brief.md)"`
Any commits there? Read their subjects, fix the brief first, then answer or plan. And when you ship work on a project,
update its brief in the same run.

## Tasks are inbox items
A task is a normal inbox item (see the `inbox` skill) with two extra frontmatter keys:
```markdown
project: koji-app
after: another-task-slug      # optional: slugs that must be done first, comma-separated
```
- **Next task** = the project's oldest open item whose `after:` items are all done (or deleted).
- The app's Inbox has a sidebar per project with the goal, a status dropdown, and progress.

## Rules
- Add a project: create the folder and `project.md`, add a row to `_index.md`.
- Break it down: Koji drafts tasks from the goal as inbox items, 3–6 at a time, not a flood.
  The user edits freely.
- **Planning vs active:** while a project isn't `active`, Koji only plans and writes tasks. It edits
  code inside `path` only when `status: active` (set by the user). Same for its tasks: a `for: koji`
  item in a non-active project gets a plan or a reply, not the work.
- Which project? Match the working folder or the user's words against name and path. One match: go.
  Zero or several: ask via an inbox item. Never guess.
- Never name the Private section of `brain/user.md`. Work the user keeps in its own section stays there (see `brain/user.md`).
- Heartbeat picks the next task from `active` projects (the app's gate digest lists them).
- **Close finished projects.** When an `active` project has no `open` or `later` tasks and its goal is met, set
  `status: done` and say so in the `GOALS.md` log. Umbrella projects with no end (like `koji-app`) and projects whose
  goal names a later phase stay `active`. Closing lets the dream cycle clear the old done tasks; the user can reopen
  a project from the status dropdown.
