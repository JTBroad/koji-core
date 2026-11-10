# Mark Rober

Ex-NASA engineer. Builds an absurd engineering challenge and films the attempts. Studied 2026-10-29 from 6 videos
(egg drop from space, octopus maze, unhittable ball, car thieves, Alcatraz, crow puzzles) plus his 2023 MIT speech.
Typical length: 17–27 min. Raw notes: `work/markrober.md` (gitignored, may be gone).

**The core idea:** a clear goal, a visible prize, and failures you can count on the way to it. He treats failure as a
death in Mario, not a loss. Each one is a funny setback and a lesson, never shame.

## The arc
Percentages are of runtime. The **loop** (beats 6–8) repeats 2–5 times. That's the body of the video.

| # | Beat | When | What happens |
| --- | --- | --- | --- |
| 1 | **Cold open hook** | 0–2% | Show the challenge and the prize in the first sentence. "This is X. And this is Y." Then "The only problem is…" |
| 2 | **Stakes** | 2–5% | Why it's hard or matters: a number ("a car is stolen every minute"), a record, or "the most draining video I've ever attempted". |
| 3 | **Backstory + cast** | 5–15% | Personal origin (childhood street, crows that bully him) and named characters: an animal (Cheryl the crow, Sashimi the octopus), friends, an expert. |
| 4 | **The plan** | 10–20% | An animated diagram. Break the challenge into numbered parts ("a nine-part course"), each with a mock-grand name: "AKA the scales of justice". |
| 5 | **Build montage** | short | Says so out loud: "a 10-second build montage". Fast cuts, CAD, laser cutter, 3D printer. |
| 6 | **Test** | loop | Try it. Ironic warning first: "What could possibly go wrong?" |
| 7 | **Failure** | loop | It breaks, and he counts it out loud: "After three failed attempts…" Plays it for laughs. |
| 8 | **Science explainer + pivot** | loop | A cut to animation explains why it failed (Magnus effect, a key fob "whisper and yell"). The fix follows from it. |
| 9 | **Lesson → sponsor** | 45–60% | A small lesson ("think like an engineer: failure is part of the process") bridges into the ad, then "Now back to Cheryl." |
| 10 | **Climax** | 85–92% | The final attempt. "The music kicks in at the juicy part" (his own words). Slow-mo, replay with a red arrow. |
| 11 | **Payoff** | 90–95% | The prize is won. A short line: "Touchdown confirmed." "We're free!" |
| 12 | **Callback ending** | last 5% | Return to the cold open's object or joke, plus one human lesson. End on a joke or the callback. Never a recap. |

## Pacing (measured)
- Median shot 1.6–2.0 s; mean 2.4–3.1 s.
- Hook and climax run 35–48 cuts/min. Explainers and talk slow to 8–16. The cut rate rises before the payoff.
- Nothing static lasts longer than one spoken sentence.

## Voice
Mark Rober talks to one curious kid next to him: plain words, numbers made physical, and he's excited about the physics.
- Openers: "This is…", "Now,", "So", "And". "The only problem is…" turns the stakes.
- "AKA the ___" names each part. "Sure enough", "at which point", "Once again" keep the steps moving.
- "Juicy" for the good part ("juicy physics", "juicy nuggets").
- Humor: self-roasts ("the slightly dumber pair of brothers"), understatement ("extremely challenging"), giving objects
  feelings ("old girl, you're in for a ride"), running gags with a named person ("Thanks, Bill"), and dramatic names
  for small moments ("my Apollo 13 moment").

## Visual language
His explainer inserts are flat vector animation, and that's the part to copy.
- **Backgrounds:** flat charcoal (`#2b2b2b`) for science, or a bright pastel scene (teal sky, green grass, pink house) for "how it works".
- **Shapes:** solid flat colors with no gradients. Simple icons, slightly cute (an octopus on a pedestal vs. a cat).
- **Palette:** saturated primaries on white: red `#e63a2e`, blue `#2f6fd6`, green `#1f9e4a`, yellow `#ffd23f`, orange `#f28c28`.
  His set uses them as big chevrons and rings.
- **Callouts:** a thick red arrow pointing at the detail, drawn on over the frame.
- **Captions:** key quotes in a white, all-caps, bold sans-serif box on black, low center ("FINAL ANSWER?").
- **Labels:** part counters ("PUZZLE 3 / 9"), the failure tally, and a small source credit bottom left ("youtube/NBC12").
- **Diagrams:** thin grey lines that draw on (a tree of life, signal paths), with colored icons dropping into place.

## On our stack
We have no voice and no footage, so on-screen text and animation carry the story.
- Narration becomes **caption boxes**, one short line at a time, in his voice ("The only problem is…").
- Every beat is a **flat-vector scene** in HyperFrames: the prize, the plan diagram, the attempts.
- **Failure tally** sits on screen and ticks up with a thud: ✗ ✗ ✗ ✓. It's the spine of the video.
- **Red arrow + replay** for the decisive moment: freeze, draw the arrow, play it again slower.
- **Music:** playful and mid-tempo (about 100 BPM) through the loop, a short silence at the last attempt, then a big
  drop at the climax. If music is still broken (see `make-video`), ship it silent and let a bigger cut rate carry the climax.
- Font: Montserrat 900 for captions and titles (Arial Black won't render).

## Short version (60–120 s)
Keep the arc and drop the sponsor beat.
`hook 0–5 s → stakes 5–10 → plan 10–25 → 2–3 loops of test/fail/fix 25–75 → climax 75–90 → payoff + callback 90–110 → end card`.
Shots 1.5–2 s. One caption per shot.

Tested with a 92 s silent sample: Koji alone overnight, 3 parts, 2 counted fails, vault.
- Silent cut: a caption needs about 3 s to read, so text shots run 3–4 s. Keep Rober's 1.5 s cuts for the climax, where shots carry one or two words.
- Fill the frame: draw props at 2–2.5× the size that feels natural on a 1920 canvas. At normal size the first render looked empty.
- Its composition is `starters/mark-rober.html`: bot, vault, tally, caption, red arrow and lab background are all there.
