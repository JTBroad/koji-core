---
title: Test app changes on a scratch instance, not on the live Koji
tags: [koji-app, testing]
created: 2026-10-06
---

Engine changes that touch chats, sync, or the supervisor are tested against a throwaway copy
so the running app (and the user's chats) are never the guinea pig.

Recipe that worked (2026-10-06):
1. Make a scratch instance with `app/new-instance.mjs`.
2. Build to a side folder: `astro build --outDir dist-test`.
3. Run it with `KOJI_HOME=<scratch>` on a spare port (4399) and drive it with `curl`.
4. Send an `Origin` header on every POST, or the app answers 403 (CSRF guard).
5. For a copy's own `up.mjs`, unset `KOJI_JOB` and `KOJI_HOME` first. Inside a beat they would
   otherwise ping Koji's own supervisor.

Surprise worth remembering: a copy's own sync script can be too old to report JSON, so a copy
needs one terminal bootstrap run before the UI can update it. See [[strengthen-handoffs-before-infrastructure]]
for the same instinct (fix the handoff before adding tech) and [[agents-need-layered-evaluation]] for how to judge a change.

A chat turn in the app has a 30-minute limit, so engine-heavy tasks need a turn of their own.

Chats run as children of the app server (`KOJI_JOB=chat`), so restarting the supervisor from inside a chat kills that chat. Use a detached helper that waits for jobs to end (2026-10-09: `work/restart-app.mjs`, launched via WMI). The supervisor still has no stop command.

Scratch-copy gotchas (2026-10-11, from the share test copy):
- Cleaning up: `rmdir` the `node_modules` junction BEFORE `rm -rf` of the folder, or rm follows the junction into the live folder and deletes its modules. To skip `npm install` in a scratch onboarding test, junction the live `node_modules` in.
- Running a copy's `up.mjs` from a Koji chat or beat inherits `KOJI_HOME`, `KOJI_JOB` and `TERM_PORT`: it restarts the parent Koji instead, or the copy gets the wrong terminal port. Clear all three first.

More gotchas (2026-11-01):
- A scratch server froze about 11 s around one screenshot (two requests both took 11.3 s), which blanked a shot for several rounds. Workaround: wait and reload in the screenshot script. Cause unknown (maybe a sync step on a non-git home); check it if the live app ever stalls.
- In this shell, heredocs eat backslashes, so regexes with `\s` get mangled. Use the Edit tool for code with escapes.
