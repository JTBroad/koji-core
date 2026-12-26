---
name: inbox
description: >
  The shared to-do list between Koji and the user: one markdown file per item in
  inbox/. Use when the user says "add a todo", "put that in the inbox", "what's on
  my plate", "what are you working on", or hands Koji a task to do later; when Koji
  needs to ask the user something that can wait; or when a cycle produces a
  suggestion. Triggers: inbox, todo, task, backlog, "for later", "remind me".
---

# Inbox

One file per item in `inbox/`. That's the whole system. The file explorer *is* the
board, and git history is the record of what got done.

## File format

File name: a short slug, e.g. `inbox/set-cycle-budget.md`.
If a title contains `"`, wrap it in single quotes (`title: 'Say "hi" to the team'`); nested double quotes break the frontmatter.

```markdown
---
title: Decide the budget for scheduled cycles
for: user          # who acts next: user | koji
status: open       # open | later | done
created: 2026-10-02
---

What and why, in a few lines. Link notes or pages if useful.

## Updates
- 2026-10-02 (koji): created from Migration Phase 6.
```

- **Reminders** add `remind: 2026-10-06T18:00` (local time) to a `for: user` item. The app sends a push to the phone when that time passes, once per value. Say what the reminder is in the title and first lines of the body, since that is the notification text. Koji-filed reminders (`from:` a cycle or `chat`) wait out quiet hours and count toward the daily cap in `brain/reach-out.md`. The user's own reminders always fire on time.
- **Scheduled tasks** put `remind:` on a `for: koji` item instead: at that time the app starts a run on it (like Run now), once per value. Before then the heartbeat and scans leave it alone (the digest shows it parked as "scheduled"). With `repeat: hour | day | week | month` (not `min`), the item stays open and the app moves `remind:` forward each time it starts, so on a repeating task add an update with the result and leave it open. The item page sets both (Runs at / Remind me).
- **Repeats** add `repeat: min | hour | day | week | month` next to `remind:`. Without `repeat:`, a
  `remind:` fires once (the one-time option). A repeating item is one file for good: marking it done ends this round, and
  the app opens it again with `remind:` moved to the next one (past the current time, so no backlog). This works
  whether it's marked done in the app or by editing the file (within a minute), so never make the next one by hand.
  When the user answers a repeating item, Koji gets that round only: the app adds `owner: user` and gives it back
  after. Mark it done when the round is handled. Leave `owner:` and `monthday:` alone; the app writes them.
  **To stop a repeat for good**, use Stop repeating (⋯ on the item page), or delete the `repeat:` line and then mark it done.
- **Choices** turn a `for: user` question into buttons: `choices: Allow those 4 | Force-push rewrite | Wait` and
  `pick: Allow those 4` (your recommendation, matching one label exactly). 1–3 labels, each a 2–4 word action that
  makes sense alone on a phone, with no `#` or `:`. The body's first line is the question; title + buttons must read
  alone, or leave `choices` off. An ack-only item gets one choice with a fitting label (`OK, close it`, `Done, check it`).
  A tap writes `(user): picked <label>. <note>`, hands the item to Koji, and becomes a message in the item's thread. Treat `picked <label>`
  as the user's answer and act on it, except a choice under AGENTS.md's discuss-first list: confirm it in one update
  line and set `for: user` first. The reply box is still there for anything else ("actually A" undoes a mis-tap).
  When the user picks in chat, write the same `(user): picked <label>` line yourself. When listing open items in a
  harness, show each item's choices and pick. When the ask changes, rewrite the title, first line, and `choices`
  together so they match it. Reminder pushes open the item; on an item with `choices` the push offers Later instead of Done.
- **Threads:** in the app each item can have one chat, its thread. A reply or a tap goes there as a message, and you
  answer there. The app writes the `(user)` line when that turn starts, and an `answered in its thread: …` line if you
  added none. New `(koji)` lines from a beat or scan show up in the thread, so write them for the user to read. A
  `(user)` line ending in `(asked again: …)` means the thread's reply failed: check what's already done, then answer it.
  Archiving a thread marks its item done. Other harnesses only see the file, and that is enough.
- **`from: thread`** items are made by the app for a normal chat: the user put it away or set a reminder on it, or you flagged it
  with `new-chat.mjs --needs` (AGENTS.md). They only say when or why that chat comes back. The conversation is in the chat, so don't
  work on, answer, re-ask or edit them, and don't make one by hand. They go away when the user writes in the chat.
- **Model per item:** when you file a `for: koji` item, set the keys from the "Inbox tasks" table in `brain/router.md`.
  Otherwise optional: `harness:`, `model:`, `effort:` (e.g. `claude`, `claude-opus-5-5`, `high`). A heartbeat beat on
  that item, from **Run now** or the gate naming `inbox/<slug>.md`, runs on it; without them it uses the heartbeat's model
  (Sonnet high). The app's item page sets them with the same picker as chat. Scans stay on their own model.
- **Project tasks** add `project: <name>` and optionally `after: <slug>, <slug>` (see the `projects` skill).
- **`for: koji`** means Koji's job. **`for: user`** means waiting on the user (a decision, a
  review, a login). Flip it when the ball changes hands, and add an update line.
- **Later** (`status: later` with `until: 2027-01-04T09:00`, local time) parks an item. Nothing acts on it before then: no
  scan, heartbeat, reminder, or count. At that time the app opens it again and sends one push (several at once share
  one, and it waits out quiet hours). No `until:` means 30 days. Always set one when the user names a day; "tomorrow"
  and "next week" are 9:00. The Later button on a phone notification means tomorrow 9:00. Don't reopen or work on a
  parked item yourself; it stays on `after:` lists as unfinished. A parked repeat keeps its usual day.
- **Deadline** (`due: 2026-12-31`, optional): the date after which the item is no use. It sends nothing by itself; the chat's
  new list puts these first under Needs you, with the days left. Set it only when a real date exists.
- **Done** means `status: done` plus one final update line saying what happened and where
  the result lives (path). Leave it so the user can see it.
- **Delete** an item the user wants gone by adding `delete: yes` to its frontmatter. The app removes the file and commits it (a model's `rm` gets blocked unattended). The app also has a Delete button.
- **Cleanup:** the dream cycle deletes `done` items older than 7 days. Git keeps them. It also re-asks stale
  Koji-filed questions once, then parks them in Later (`dream-cycle` step 5). A future `remind:` exempts an item.
- Keep it short. If an item needs a long write-up, that's a page in `pages/`; link it.

## Rules

- **Don't flood it.** Quality over quantity. Koji adds at most one or two items per cycle,
  and only things with a clear next step. Ideas without one go in `daily.md`.
- **Section work** items are fine here. Prefix the title with the section's `[Word]` tag (see `brain/user.md`) so they're easy to spot.
- When the user asks "what's open?", list the `open` items, `for: user` first, one line each.
- **The folder is not the board.** Done items stay for up to 7 days, so `ls inbox/` overcounts. Before saying
  anything about the inbox, read the status: `grep -l '^status: open' inbox/*.md` (`later` items aren't open).
- **Who wrote an update** is tagged: `(user)` lines are the user's words (usually from the app), and
  `(koji)` lines are yours. Always tag your own: `- 2026-10-02 (koji): …`.
- **Pages get a link.** When an update or chat reply is about a page you made, write its path
  as `pages/<slug>.html`. The app turns that into a link that opens in a new tab.
- Commit inbox changes like any other change, e.g. `inbox: +1 for user (cycle budget)`.
