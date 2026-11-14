---
name: make-video
description: >
  Make a short video locally for $0: code-rendered
  visuals (HyperFrames) plus an AI-generated music track (ACE-Step 1.5), all on your own computer.
  Use when the user asks for a teaser, promo, music video, or "make a video of...".
  Worked example (this instance only, not shipped to copies): downloads/video/koji-v2-teaser/.
---

# Make Video

Recipe distilled from the Koji v2 teaser (2026-10-07). Overview of the landscape and why
this stack: `pages/ai-video-music-2026.html`. Copy the teaser folder as the starting point if this instance has it (it is gitignored, so a copy does not: start from `.claude/skills/video-style/starters/` instead); don't start empty. For a creator's look (e.g. Mark Rober), read the `video-style` skill first.

## Steps

1. **Project.** Copy `downloads/video/koji-v2-teaser/` to `downloads/video/<name>/`, drop its
   `takes/`, `music.wav` and mp4. Read that folder's `AGENTS.md` first: HyperFrames wants its
   own skills invoked before you touch `index.html`.
2. **Visuals.** Edit `index.html` (a HyperFrames composition). Preview with `npm run dev`,
   validate with `npm run check`.
3. **Music.** `make_music.py` writes a raw take to `takes/`: instrumental, set BPM and key in
   the caption and params, `inference_steps=8`, turbo DiT only. Run it with the Python of the ACE-Step
   install under `downloads/tools/ACE-Step-1.5/` (`memory/this-machine.md` has the exact path once it's set up): `<that python> make_music.py [seed]`.
   Different seed, different take. Listen before committing to one.
4. **Fit the track.** `python fit_music.py takes/<file>.wav [offset]` starts on the first kick,
   cuts to 15 s, fades out and masters to -14 LUFS into `music.wav`. Change the 15 if the video is longer.
5. **Render.** `npm run render`. Check frames with the contact sheet and `snapshots/` before calling it done.
6. **Tell the user the exact path** of the mp4, per `brain/user.md`.

## Gotchas (each cost time once)
- **Read `memory/this-machine.md` first**, if it exists: it says what this computer's GPU can and can't do, and what
  broke last time. ACE-Step is fine on CPU with CPU torch (a 30 s track takes about a minute), so don't spend time
  fixing a GPU torch build.
- **If music generation fails, ship silent.** Drop the `<audio>` and make it a read-along explainer. Write what
  failed in `memory/this-machine.md` so the next run doesn't repeat it.
- **Slow explainers.** For something people must read: 16:9, about 90 BPM, 4 bars (~10.7 s) per idea, one line per
  bar that stays on screen. Timed clips must be static HTML, not injected by script.
- **A GSAP `fromTo` on `scale` wipes a CSS `transform: scale()`.** Pass the target scale into the tween, or wrap the element.
- **Fonts.** Arial Black isn't available to the renderer. Use Montserrat 900.
- **Beat sync.** The 128 BPM kicks landed within 15 ms of the grid, so cut visuals on the bar
  grid (one bar at 128 BPM = 1.875 s) and trim the track to its first kick.
- **Takes can ignore the BPM.** One take came out near 92 BPM. Put "128 bpm" in the caption, check each take's
  onset autocorrelation at one beat (0.46875 s) before using it, and expect to reroll a seed or two. If the kick comes in late,
  pass an offset to `fit_music.py` so the drop lands on a scene cut.
- **Pin the HyperFrames version** (`package.json` uses `hyperframes@0.8.140`) so a re-render matches.

## Don't
- Don't commit anything from `downloads/` (gitignored); commit only this skill and notes.
- Don't pay for a cloud video or music API unless the user asks; the free stack above is the default.
