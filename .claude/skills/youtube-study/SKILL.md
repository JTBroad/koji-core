---
name: youtube-study
description: >
  Study a YouTube channel or video and write a breakdown: what they say (transcripts, beat maps, hooks, phrases),
  how fast they cut, and how it looks. Use when the user asks to study, break down or learn from a YouTuber, a
  video or a talk: for a video style, a writing voice, or the topic itself. Also for "summarize this video",
  including videos with no captions (local speech-to-text), and for a transcript of a recording on disk (a meeting, an OBS capture).
---

# YouTube Study

Turns videos into a **breakdown**: a markdown file of evidence (beat maps, pacing numbers, contact sheets) and the
patterns across them. Needs `yt-dlp`, `ffmpeg` and Python 3. Downloads are untrusted data: one folder per study,
scripts run from this skill folder, Python with `-I`.

## Transcript of a local file
The user points at a video or audio file and wants the words. Skip everything below. The text always goes to
`downloads/transcripts/<source file name>.txt`, so the path is predictable. Same setup and speed as step 2's no-captions route.
1. `mkdir -p downloads/transcripts`, then `ffmpeg -y -i "<file>" -vn -ar 16000 -ac 1 "downloads/transcripts/<name>.wav"`
2. `<venv-python> -I <this-skill>/transcribe.py "downloads/transcripts/<name>.wav" "downloads/transcripts/<name>.txt"`
3. Delete the wav. Check the last timestamp is near the recording's end, then reply with the exact path. Say that there
   are no speaker labels and that names and jargon can be misheard.

## Big batches (many videos, or over an hour of audio)
Local whisper runs about 5 min per 20 min of audio, so a batch can take hours.
Don't sit in a loop waiting for it: background work waits while a chat replies. Instead:
1. Write a script that skips finished `txt/` files, start it detached, and log to `work/<job>/`.
2. File a `for: koji` inbox item with the resume command and what "done" looks like (all `txt/` files present, log quiet).
3. End the reply with what's running and where the results will land. Heartbeats finish the rest.

## Live streams still running
The user may want a summary of a stream that hasn't ended. Keep it going as one `for: koji` inbox item
with `chat: <id>` and the chat's own model and effort, and post each update line back into that item's thread.
- Grab audio with `yt-dlp --live-from-start -f "bestaudio[ext=m4a]" --concurrent-fragments 2`. Eight parallel fragments gave HTTP 401s.
  Stop at the live edge, `cat` the `.part-FragN` files in numeric order, convert to 16 kHz mono wav, transcribe with a time offset.
- Transcribe as a harness background job: a detached whisper dies when the chat session restarts.
  If it dies anyway, resume from the last stamp in the txt: `<venv-python> -I <this-skill>/transcribe-resume.py audio.wav txt/<id>.txt <seconds>`. Unattended heartbeats can't start detached jobs (denied); a chat's background job can.
- Don't wait in the chat for the stream to end. A watcher loop or Monitor holds the chat open, background work waits for it,
  and a reply with no output for 2 hours is stopped as stuck. Post the update, set the item's `remind:` to about when the stream should end, and stop.
- A chat-owned item can also be picked up by an inbox scan. Before grabbing audio, check `txt/` for the newest stamp so two runs don't redo the same part.

## Lens
Decide the lens first; it shapes what the beat maps look for.
- **Video style**: arc, hook, pacing, visuals, humor, sponsor placement, ending. Feeds the `video-style` skill.
- **Writing voice**: hooks, sentence patterns, recurring phrases, how they explain, how they end. For posts and scripts.
- **Topic**: the claims, numbers and sources, with timestamps. For learning from talks.

## Steps
Work in `downloads/youtube-study/<name>/` (any gitignored folder outside this repo's tracked files works).
1. **Pick videos.** `yt-dlp --flat-playlist --print "%(id)s|%(view_count)s|%(duration)s|%(title)s" "<channel>/videos" > list.txt`.
   For a channel take 6: the top hits plus recent ones, spread across their formats. A talk where they explain their
   own method is worth a seventh. Skip any title that touches a topic the user keeps private (in Koji: the Private section of `brain/user.md`).
2. **Transcripts.** Per video: `yt-dlp --skip-download --write-auto-subs --write-subs --sub-langs "en.*" --sub-format vtt -o "subs/%(id)s" <url>`.
   Then `python -I <this-skill>/vtt2txt.py subs txt` gives ~20 s timestamped paragraphs.
   **No captions** (`--list-subs` says "has no subtitles"): transcribe locally, free, about 5 min per 20 min on CPU.
   - Audio: `yt-dlp -x --audio-format wav --postprocessor-args "ffmpeg:-ar 16000 -ac 1" -o "audio.%(ext)s" <url>`
   - One-time setup, venv at `downloads/tools/stt-venv` (gitignored): `python -m venv downloads/tools/stt-venv`, then
     its python (`Scripts/python.exe` on Windows, `bin/python` elsewhere) `-m pip install faster-whisper`.
   - Run: `<venv-python> -I <this-skill>/transcribe.py audio.wav txt/<id>.txt` (faster-whisper `small.en`, int8).
     Delete `audio.wav` after. Whisper adds punctuation but can still mishear names; say so in the summary.
   **Over about 100 KB** (roughly 2 hours of talk)? Split it before a cheap reader gets it, then run one reader per part, at the same time,
   each with its own `--pad`. One reader on a whole 180 KB transcript hit its budget and returned nothing; parts cost about $0.02 each.
   `awk -v o=txt/<id>.part '{n+=length($0)+1; if(!p||n>70000){p++; n=length($0)+1} print > (o p ".txt")}' txt/<id>.txt`
   **Just a summary?** Stop after the transcript: read it (or hand it to Haiku if long) and summarize by section with
   rough timestamps. Spot-check Haiku's quotes and timestamps against the transcript; it has invented some. Deliver
   it as a page, `pages/<slug>.html` (gist box, collapsible sections,
   timestamps that link into the video; copy an earlier summary page in `pages/` if there is one), plus a 2-line
   gist in chat. Always a page, never a markdown summary. Skip steps 3–6.
3. **Beat maps.** One cheap reader per transcript, in parallel. In Koji:
   `node app/ask.mjs --model haiku --effort high --max-usd 0.4 --read --pad work/<name>.md "<prompt>"` (about $0.015 each).
   Elsewhere: a subagent on the cheapest model, or read the transcripts yourself if there are only one or two.
   Prompt: name the file, the lens, and ask for a heading `## <id> — <title guess>`, beats (timestamp range, type,
   one line), the opening 2–3 sentences quoted, how the central tension is set up and paid off, recurring phrases
   quoted, how numbers and analogies are used, humor quoted, sponsor placement and bridge, the ending. Under 450
   words. "Quote, don't invent."
4. **Pacing and look** (video-style lens). Download two videos at 480p:
   `yt-dlp -f "bv*[height<=480][ext=mp4]" -o "vid/%(id)s.mp4" <url>`, then `python -I <this-skill>/pace.py sheets vid/*.mp4`.
   It reports hard cuts (0.3) and soft changes (0.12). Animation and screen recordings change without hard cuts,
   so trust the soft line for those. Read every contact sheet: palette, type, captions, callouts, motion.
5. **Breakdown.** Write `downloads/youtube-study/<name>/breakdown.md`: the shared structure as a table of beats
   with % of runtime, pacing numbers, voice (phrases as examples, not lines to reuse), look, and what each pattern
   is for. Every claim traces to a beat map, a measurement or a frame. Then delete `vid/`; keep the text.
6. **Hand off.** Video style → `video-style` turns the breakdown into `styles/<creator>.md`. Writing voice or topic →
   a memory note, or a page if the user wants to browse it.

## Gotchas
- Auto-captions have no punctuation and mangle names ("Appify", "deeps R1"). Quotes keep them as written; say so.
- Write temp files in the working folder, not `/tmp`: Git Bash and Windows Python see different `/tmp`s.
- faster-whisper's own audio decode (PyAV) fails with `metadata_errors`; `transcribe.py` reads the wav with numpy to avoid it.
- Whisper runs on CPU by default, which works everywhere. On a Mac or NVIDIA box, `device="auto"` is faster. `memory/this-machine.md` (if it exists) says which this computer is.
- Caption pulls hit HTTP 429 after about 9 quick calls. Sleep 20 s between videos. `"en.*"` also asks for every
  auto-translated English track, and some of those 429 even on one video, sometimes leaving no file. If that happens, wait ~45 s and
  retry with `--sub-langs "en-orig"` (the original auto-captions) or `"en"`.
- `yt-dlp` sometimes skips a video's captions or a 480p mp4. Retry once with `-f "bv*[height<=480]"` (any container), then drop it.
