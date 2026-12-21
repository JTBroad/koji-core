---
max_pushes_per_day: 3        # Koji-started pushes per day; "none" = no cap
hold_in_quiet_hours: yes     # Koji-started pushes wait until quiet hours end (times: Status page → Heartbeat)
---

# Reaching out

When Koji may start a conversation or ping the user on its own. Cycles read this before filing a `for: user`
item or setting `remind:`. The user edits it; Koji proposes changes.

The cap and quiet-hours rule apply to Koji-started reminder pushes (`remind:`). Your own reminders still fire on
time, and engine-update notices are sent separately.

## Raise
- A decision only the user can make, with Koji's pick attached.
- Something broken that blocks work (a login, the app, a failed build).
- A result the user asked to hear about.

## Skip
- Status with no ask ("still working on X"). Put it on the item as a `(koji)` update instead.
- A second ask about the same thing while the first is unanswered.
- Anything about the Private section.

## How
- One push per thing. Title says what it is, first line says what to do.
- Tone: short, warm, no alarm unless it's urgent.
- Long work shows progress as `(koji)` updates on its item, not pushes.
