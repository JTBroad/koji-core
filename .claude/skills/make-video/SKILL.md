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

0. **Long job?** Anything past about a minute, narrated, or a full lemo-opuscar film can take over half an hour.
   A chat reply may run that long (12 h limit), so finish it there and say up front that it will take a while.
   If the user wants it done later, file it as a `for: koji` inbox task (see `AGENTS.md`).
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
4b. **Narration (optional, $0).** Skip it for music-only videos. Scripts in `narration/` are copied from
   lemo-opuscar (MIT, credit in each header). One-time setup: `python -m venv downloads/tools/narration-venv`, then
   `downloads/tools/narration-venv/Scripts/python.exe -m pip install kokoro-onnx faster-whisper "av<19" soundfile soxr numpy`
   (`bin/python` on macOS/Linux), and put `kokoro-v1.0.onnx` + `voices-v1.0.bin` (~350 MB, kokoro-onnx GitHub releases,
   `model-files-v1.0`) in `downloads/tools/kokoro/`. Then, with that Python as `$PY` and `N=.claude/skills/make-video/narration`:
   1. Write `lines.json`: `[{"id":"intro","text":"...","voice":"bm_george","speed":0.95}]`.
   2. `$PY $N/tts.py lines.json voices/` writes `voices/<id>.wav` and `dur.json` (use the durations to time scenes).
   3. `$PY $N/asr_check.py lines.json voices/` reads each line back with whisper (exit 1 = words differ). Names and symbols
      ("Koji", "$0") need an `"asr"` field with the spelling whisper hears, or write the line plainly ("for free").
   4. `sh $N/mix_voice.sh music.wav voices/intro.wav mix.wav 1` ducks the music 8 dB, starts the voice at 1 s, masters to about -14 LUFS.
   5. After step 5 (render), mux: `ffmpeg -i video.mp4 -i mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -shortest out.mp4`.
   Tested 2026-11-17: 5 s line, whisper matched word for word, ~5 s to speak on CPU.
   **Default voice: Preston** (Koji's default), the same voice in chat too. He's a Phonon voice, not Kokoro, so for step 2 run
   `state/voice/venv/Scripts/python.exe $N/phonon.py lines.json voices/` (`bin/python` on macOS/Linux; `node app/voice-out.mjs` installs it). English only, no `speed`.
   Use Kokoro for other languages or another character. **Its voices:** all 54 are on `pages/kokoro-voices.html` (this instance only), with the makers' grades. Best for English: `af_heart` (A), `af_bella` (A-).
   **Japanese and Chinese:** `tts.py` reads them badly. Turn the text into sounds with `misaki[ja,zh]` first (its own venv, with `unidic-lite` instead of `unidic`),
   then call `create(..., is_phonemes=True)`. Don't use `JAG2P(version='pyopenjtalk')`: it adds pitch marks this model reads as noise.
   Very short lines (under about 1 s) are Kokoro's weak spot, so give it a whole sentence.
   I can't hear it: whisper only proves the words, not the taste. Ask the user to listen.
5. **Render.** `npm run render`. Check frames with the contact sheet and `snapshots/` before calling it done.
6. **Tell the user the exact path** of the mp4, per `brain/user.md`.

## Long narrated videos (many short scenes)
For minutes of narration with a picture per line, skip HyperFrames and draw frames with `@napi-rs/canvas`, piped as raw RGBA into ffmpeg.
It ran at about 55 frames a second per process at 1080p, so an 11-minute film rendered in 3.5 minutes with 8 processes (2026-12-25).
- Make every frame a pure function of time, `draw(ctx, t)`. Then parts render in parallel, stills are free, and a fix redoes one part.
- Build `timeline.json` from the real clip lengths first. Whisper's word times (`words.json`) can cue pictures to the spoken word.
- Pictures: `@iconify-json/fluent-emoji-flat` (3,000 flat SVG icons, MIT) plus a few drawn shapes. Look at contact sheets of stills before rendering.
- Check sync by lining each voice clip up against the finished audio. Whisper's start times are off by up to a second after silence.
- Numbers in a picture are claims too: draw charts from the real data.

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
