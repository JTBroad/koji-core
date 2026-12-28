# What's new

The app posts these lines in the "What's new" chat after an update (`app/src/lib/whats-new.ts`), and a release puts them on GitHub.
Newest first. One `## vX.Y.Z` heading per version with 1 to 5 lines under it: what you can do now, and where to find it. Everything here is public.
`## vX.Y.Z (important)` makes copies take the update at their next hourly check instead of within a day. Use it for urgent fixes only.

## v0.3.5
- **Fewer built-in skills:** only the ones Koji needs to run come with it now. This update removes the video, design, research, PR guide and other extra skill files you haven't changed. To keep using one, ask your agent to bring it back from git.
- **On your phone, step by step:** set it up with Tailscale by following From your phone in README.md, or ask your agent to walk you through it.
- **OpenCode, with a model on your own computer:** a new harness, off until you switch it on. Status → Setup → Harnesses; the setup is in APP.md.
- **Background jobs show how far they are** on the chat's Still running row.
- **Fixes:** no more blank reply after a stopped background job, "job finished" messages reach their chat, page links ending in .html open, and voice mode always shows whether the mic is on.

## v0.3.4
- **What's new, in your chats:** after an update, this chat comes to the top of your list with what changed. Ask about any of it right here. To turn it off: Status → Setup → Engine → Tell me what's new.
- **Undo an update:** Status → Setup → Engine → Undo update. Your notes and chats stay as they are, and that version stays away until a newer one comes out.
- **Failed updates speak up:** if an update can't go in, you get a task that says why and what to do.
- **Urgent fixes arrive faster:** an update marked important goes in within about an hour instead of a day.

## v0.3.3
- **Hands-free on a weak connection:** a short signal drop no longer loses what you said. It tries again and keeps recording.
- **A word after a pause is kept,** even if Koji was still checking whether you were done.

## v0.3.2
- **Teach Koji its name:** read three short lines so it learns how you say it. Status → Setup → Voice.
- **Any name works:** if you call your agent something else, voice mode listens for that name, and "thanks" plus the name ends the talk.

## v0.3.1
- **Say "Koji":** hands-free that waits for its name, so it doesn't answer the whole room. Voice mode → Say "Koji", above the bar.
- **Install voice from the app:** one button, no terminal. Status → Setup → Voice.
- **Half-typed messages stay put:** each chat keeps its own unsent text on that device.

## v0.3.0
- **One list:** tasks and chats live together, and every task has its own chat. What needs you is at the top.
- **One at a time:** answer what's waiting, one question per screen. Chat → Needs you → One at a time.
- **Voice mode:** talk, and hear the answer. Tap the wave button in the message box.
- **Later and Remind me on any chat:** the clock at the top of a chat, or ⋯ → Remind me.
- **Long jobs:** a reply can work for up to 12 hours.
