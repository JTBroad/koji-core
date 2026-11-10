# Fireship

Fast, sarcastic dev videos. Studied 2026-10-29 from 6 videos covering both formats: **100 Seconds** (C, Brainf**k)
and the **Code Report** (DeepSeek R1, Deno joins Cloudflare, reverse-engineering Adobe), plus *10 Programmer Stereotypes*.
Raw notes: `work/fireship.md` (gitignored, may be gone).

**The core idea:** maximum information per second, deadpan. Every fact gets a visual pop, and every third sentence
is a joke. No warm-up and no recap.

## Format A: X in 100 Seconds
Strict: 100–130 s total. No sponsor, no humor setup, just density.

| # | Beat | When | What happens |
| --- | --- | --- | --- |
| 1 | **Definition hook** | 0–10 s | One sentence: "[X], a [adjective] [category] famous for [big claim]." Big title card. |
| 2 | **History** | 10–25 s | Year, creator, why it was made. A vertical timeline with the year highlighted. |
| 3 | **The key tension** | 25–45 s | What makes it special, stated as a contrast: "designed for humans, yet provides low-level control over memory." |
| 4 | **Get started** | 45–55 s | "Install X. Create a file ending in .x." |
| 5 | **Walkthrough** | 55–95 s | Code types into an editor line by line. Each new concept gets a neon label popping beside the line. |
| 6 | **Payoff** | 95–100 s | Run it. A punchline: "Congratulations, you just said hi to your mom." |
| 7 | **Sign-off** | last 5 s | "This has been X in 100 seconds." Card: "LIKE && SUBSCRIBE". |

## Format B: The Code Report
3–6 min, tech news with opinions.

| # | Beat | When | What happens |
| --- | --- | --- | --- |
| 1 | **"Last week…" hook** | 0–8% | "Last week, [actor] [did a surprising thing]…" Two or three escalating facts, a joke by sentence two. |
| 2 | **Premise + question** | 8–20% | Why it's weird: "it's a little weird that a company… would buy a worse one." A yes/no question. "Well, on the surface, yes." |
| 3 | **Show ident** | ~15% | "…you're watching the Code Report" plus the date. |
| 4 | **History, fast** | 20–40% | Dollar figures and dates in order ($5M seed → $21M Series A → "$123 billion market cap"). |
| 5 | **Turn** | 40–60% | "But then…", "What's crazy, though…". A one-sentence explainer in layman's terms. |
| 6 | **Take** | 60–80% | Opinion with a sting. Sometimes he builds a mini version himself. |
| 7 | **Sponsor** | ~80% | Bridged by a pun on the last line: "You can trust these trust-me-bro benchmarks. And another thing you can trust is…" |
| 8 | **Sign-off** | end | One-line takeaway, then "This has been the Code Report. Thanks for watching, and I will see you in the next one." |

## Pacing (measured)
- Code Report: median shot 2.3–2.5 s, about 20 cuts/min, flat from start to end. No slow parts.
- 100 Seconds: the editor stays put, but a label, highlight or zoom changes every 2–4 s.
- Narration is fast (about 190 wpm). On our silent stack, each text beat needs 2–2.5 s.

## Voice
Deadpan, sarcastic, dense. Sounds bored while saying wild things.
- The quoted phrases below show the register. Don't paste them in: a pasted catchphrase lands as too much. Write a fresh deadpan line in the same spirit.
- Mock-precise stats: "about 99% accurate about 12% of the time", "a benchmark I just made up".
- "There's no X": "there's no garbage collector", "there's no string type". "Just to name a few."
- "That's crazy", "that's huge", "that's terrifying if you're a tech investor". "Trust me, bro."
- One-word tag endings: "I hope it gets there someday, because Adobe."
- Jokes are flagged afterward: "that's a joke, of course".
- Imperative chains in tutorials: "install", "create", "add", "compile".

## Visual language
- **Background:** near-black `#16161a`, or a VS Code-style editor (`#1e1e1e`, tab bar, line numbers, monospace).
- **Labels:** heavy uppercase sans, tight and blocky, on flat neon fills with black text: purple `#a259ff`, green `#3df27a`,
  yellow `#ffd400`, red `#ff3b3b`. Bold white word with a small subtitle under it ("MALLOC / allocate memory").
- **Callouts:** a 👆 or 👉 pointing hand next to the thing, red ✗ marks, red strikethrough on a phrase ("MEMORY SAFETY").
- **Diagrams:** memory cells as white boxes with values above and hex addresses below. Logos orbit a central logo on a dashed ring.
- **Timeline:** thin vertical ruler with years and the key year in a cyan bar.
- **Code Report collage:** tweets, headlines, charts, logos and memes stacked fast. Big white caption words with one word colored ("VIBES NOT BENCHMARKS").

## On our stack
- **100 Seconds fits perfectly.** An HTML editor, typed code, neon labels and memory-cell diagrams are exactly what HyperFrames is good at. Build this one first.
- **Code Report fits partly.** We can draw tweet cards, headline cards, charts and logos as HTML. We have no meme photos or footage, so put the joke in the caption.
- Typing: reveal code one line per 0.4–0.6 s with a blinking cursor, using static HTML with per-line clip timing.
- Every 2–4 s, something new appears: label, highlight, zoom on a line, or a small diagram.
- **Music:** none in 100 Seconds (just narration); a light lo-fi beat under the Code Report. Silent is native here.
- Font: a heavy condensed sans. If the renderer lacks one, use Montserrat 900 uppercase with tight letter-spacing for labels and a monospace for code.

## Short version
- 100 Seconds is already short. Keep it at 100 s, then the sign-off card.
- Code Report short (60–90 s): `"Last week…" 0–8 s → why it's weird 8–18 → ident → history in 3 numbers 18–35 → turn 35–55 → take 55–75 → sign-off`.

Tested with a 106 s silent sample: Format A, "Koji in 100 Seconds".
Its composition is `starters/fireship.html`: title card, logo orbit, timeline, strikethrough, editor, terminal, gate diagram, phone and captions are all there.
- Captions are static timed clips, one per 2.5 s, with a key word in yellow. They carry the narration well.
- Keep callouts (👈, labels) off the line they point at: put them in the empty right side of the editor.
