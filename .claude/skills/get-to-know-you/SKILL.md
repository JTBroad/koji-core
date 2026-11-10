---
name: get-to-know-you
description: >
  Interview the user in a few questions and write brain/user.md. Use for the inbox item
  "Interview me and fill brain/user.md" (filed at onboarding), or when the user says "get to know me",
  "interview me", or "update what you know about me". Triggers: interview, get to know, about me.
---

# Get to know you

Fill `brain/user.md` from a short conversation. Chat only: this is a back-and-forth, so if you are
running unattended (no one to answer), put one question on the item, `for: user`, and stop.

## Steps
1. Read `brain/user.md` and `GOALS.md`. Skip anything already answered.
2. Ask in **one message**, as a short numbered list, so they can answer in one go:
   - What do you do for work, and what are you building or learning right now?
   - Where are you, and what time zone? (Never assume one. If the app is set up, its zone is in Status settings
     under Heartbeat; if their answer differs, ask them to change it there, since quiet hours follow it.)
   - Which tools and languages do you use most?
   - Where do you share or follow things (platforms)? Any you avoid?
   - How do you like replies: short or detailed, blunt or gentle?
   - Anything private you want me to keep and never bring up? (I will not name it anywhere. It goes under **Private** as "kept private".)
3. Draft the file in the existing sections (Who, Technical, Goals, Preferences, How They Work With You,
   Private if needed). Plain words, one line per fact, guesses marked **(confirm)**.
4. **Show the draft and wait for a yes.** Change what they correct.
5. Write `brain/user.md`, commit it by path (`git commit -m "get-to-know-you: first profile" -- brain/user.md`),
   and mark the item done with a `(koji)` update.

## Rules
- Never invent facts. A blank section beats a guess.
- Ask once per topic. If they skip a question, move on.
- The Private section stays unnamed in every other file, commit message, and note.
