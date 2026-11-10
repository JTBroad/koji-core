---
name: flatpack
description: >
  Flatpack manuals: a how-to, setup, or fix-it guide built as an IKEA/LEGO-style instruction page in
  pages/ (cover, parts list, big numbered steps with line drawings, ✓/✗ panels), checked by screenshot,
  printable as a PDF. Use when the user wants step-by-step instructions someone will follow by hand, or says
  "flatpack", "ikea style", "lego manual", "assembly manual".
---

# Flatpack

A flatpack page is a manual a non-technical person (a relative, a partner, the user at 2am) can follow with no help.
The drawings carry the steps and the words stay as few as possible.

Files in this folder:
- `template.html`: the page skeleton, the CSS (screen and print), and the **drawing kit**.
- `shot.mjs`: screenshots and the PDF, so you can see the page.

## Steps (in order)

1. **Gather what's known.** Search memory (`memory/_index.md`) and any notes folder the user has pointed you to. Collect facts with their source paths. Done when every fact on the page has a
   source or is marked as a guess. Credentials stay where they are: name the file they live in, never the value.
2. **Cut the job into steps.** Aim for 5–9. Each step is one physical action with a visible result ("Power light blinks").
   Done when each step title is a verb plus an object and fits in about four words.
3. **Build the page.** Copy `template.html` to `pages/<slug>.html` and fill the blocks in this order.
   Drop any block that has nothing real to say:
   - **Cover**: a made-up product name in caps (IKEA-ish, e.g. GRILLMÄSTARE, FÖRSTAHJÄLP, SPARKONTO), a hero scene, and a yellow goal badge.
   - **0 · What we know**: a facts table plus source paths.
   - **Parts**: quantity, item, and one kit part each (`<svg viewBox="0 0 60 60"><use href="#fp-router"/></svg>`).
   - **Steps**: a giant number, a "done" checkbox, a title, 1–3 short sentences, and one scene.
   - **Optional reference section** (e.g. "how to read the app"): lettered `.mini` cards (A, B, C…) for menu walks
     that aren't build steps, a `.scale` bar for any good-to-bad range, and a `.step.expect` card with a "?" for
     what you'll see after.
   - **Do and don't**: ✓/✗ cards, plus one yellow ⚠ warning for the trap most people hit.
   - **Better options, ranked**: #1 in blue with a short tag ("Best long-term", "Free, today").
   - **Still unknown**: a dashed box of questions to ask, the ones that decide which option wins.
4. **Draw with the kit.** Each step's scene is an `<svg viewBox="0 0 300 170">` built mostly from kit parts:
   `<use href="#fp-NAME" x y width height/>`. Every part is drawn on a 60×60 grid. The starter kit leans toward home tech and everyday actions: router, ap, wifi,
   phone, laptop, cable, port, paperclip, hand, person, house, plug, clock, arrow, arrow-turn, zoom, ok and no.
   For any other topic (a grill, a car, a form), add the parts it needs before drawing.
   - **The one thing that matters** gets a tint: `style="--hi:var(--yellow)"` for "press or plug here", and
     `--hi:var(--blue)` for the hero device.
   - **A small detail** (a reset hole, a port) goes in a `fp-zoom` circle, with a line from the spot on the object.
   - **The action** is a `fp-hand` (turn it with `transform="rotate(deg cx cy)"`) or an `fp-arrow`.
   - **Do vs. don't** sits side by side in one scene, with `fp-ok` and `fp-no` badges.
   - Labels are at most two words. Draw your own lines (`class="l"`) only for the room, ground, shelf or cable.
   - If a part you need is missing, add it to the kit in `template.html` (60×60, same stroke) rather than drawing it once.
5. **Look at it.** Run `node .claude/skills/flatpack/shot.mjs pages/<slug>.html --pdf`, then read the PNGs it lists
   (`work/flatpack/`, phone 390px and desktop 1000px) and the first pages of the PDF. Fix anything overlapping,
   spilling past an edge, rotated wrong, or unreadable, then run it again. Done when the script prints no `WIDE`
   line and every scene reads at a glance without its text.
6. **Hand it over.** The PDF at `downloads/manuals/<slug>.pdf` is the copy for someone who can't reach the app (text
   or email it to them, or print it). Its first page is the cover, and steps never split across pages. On the page,
   the yellow "Print / save PDF" button does the same thing. Grep the page for anything that looks like a password or
   token. Put a line in `memory/_index.md` under Pages, add or update a memory note that links the page, and commit both.
   Delete `work/flatpack/` when you're finished.

## Voice on the page

Imperative, short, and concrete: "Hold 10 seconds", not "You may want to press the reset button for a while."
Bold the one value that matters in each step. Menu paths go in `.path` (yellow, monospace). The page stays
light (paper), even though Koji's other pages are dark. That's the manual look.
