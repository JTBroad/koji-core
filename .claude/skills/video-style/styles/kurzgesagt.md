# Kurzgesagt – In a Nutshell

Animated science explainers. Studied 2026-10-29 from 5 videos: phages, black-hole information paradox, Barrow scale,
memory, AI agents. Typical length: 6–15 min (older ones about 6, newer 12–20). Raw notes: `work/kurzgesagt.md` (gitignored, may be gone).

**The core idea:** start with a huge, slightly scary claim, then build up from basics with everyday analogies until
the claim makes sense. End on a quiet, hopeful line, with honest uncertainty along the way.

## The arc
Percentages are of runtime.

| # | Beat | When | What happens |
| --- | --- | --- | --- |
| 1 | **Big claim hook** | 0–4% | A dramatic, cosmic or deadly claim with a giant number. "A war has been raging for billions of years, killing trillions every single day, while we don't even notice." |
| 2 | **Title card** | ~4% | "<Topic> in a nutshell" or the title, on a clean frame. |
| 3 | **The question** | 4–8% | Asked plainly: "What IS a memory?" "Hold on, how could injecting millions of viruses… be a good idea?" |
| 4 | **Basics, in chapters** | 8–40% | Build it from zero. Numbered chapter cards ("2 – What is information?"). One concept per scene. |
| 5 | **Analogy + scale** | throughout | Every mechanism gets an everyday object (cruise missile, wax diorama, laundry room, clown car). Big numbers are stretched, then made tangible: "a hundred times more than galaxies in the observable universe." |
| 6 | **The problem / twist** | 35–55% | "But this is a problem." "Well…" The thing we just learned breaks something. |
| 7 | **Sponsor** | ~45–55% | Bridged from the topic ("This is why we've partnered with…"). Exits with "And now, back to <cute callback>!" |
| 8 | **Options / deeper** | 55–85% | Two or three possible answers. Backs one, says how sure it is: "if it's correct", "we can only speculate". |
| 9 | **Quiet takeaway** | 85–95% | A soft, wide-angle line that calls back to the hook: "quiet gods of the gigantic small universe." No recap. |
| 10 | **Outro** | last 5% | Funding credit or shop/Patreon. Short. |

## Pacing (measured)
- Scenes run about 4–5 s at a hard-cut threshold, but the camera never stops: slow push-ins, pans and drifting particles
  give a change every ~2 s. Cuts speed up (30/min) only for list or montage moments.
- Calm and even, not punchy. Narration-led.

## Voice
A curious, kind friend who is slightly in awe. Short declarative sentences, dry understatement.
- "In a nutshell", "Vastly simplifying", "The details are complicated, but…", "So far so good."
- "X is not like Y": "Recalling memories is not like loading a video and pressing play."
- Pivots: "But…", "Well…", "Wait a minute, if…". "We have a name for this:".
- "What if…?" opens every speculative step. Honest limits: "We don't know." "We can only speculate."
- Humor is deadpan and cute: "they do commit genocide for breakfast", "stored in squishy meat", "birbs", "information clowns".

## Visual language
- **Backgrounds:** deep purple-to-navy gradients (`#1b1145` → `#2b1d6b`) for space and abstract ideas. Bright cyan sky (`#4fd6f2`) for "everyday" scenes.
- **Palette:** saturated and glowing: magenta `#ff3ea5`, cyan `#3ee0ff`, orange `#ff8a1f`, yellow `#ffd23f`, lime `#9be22d`. Light sources glow (soft radial gradients).
- **Shapes:** flat vector with soft gradients, rounded everything. Isometric tiles and little dioramas. No outlines, or very thin dark ones.
- **Characters:** small, round, big-eyed (the bird mascot, simple humans). They react: wince, shrug, point.
- **Labels:** text in a rounded pill tag (pink or purple fill, white bold rounded sans): "The Barrow Scale", "Type 3". Speech-bubble quotes in rounded white boxes.
- **Particles:** drifting dots, stars and sparkles everywhere. The scene breathes.

## On our stack
Fits well: it's all animation. Our CSS shapes will be simpler than their illustrations, so lean on glow, gradients and motion to make up for it.
- Narration becomes **one short line per scene** in a pill tag or bottom caption, in their voice. Give it ~3.5 s per line.
- Build each concept as a **small isometric diorama** (CSS `transform: rotateX(55deg) rotateZ(45deg)` tiles) or a centered glowing object.
- **Camera drift on every scene**: slow `scale` 1 → 1.08 and a small `x` pan, so nothing is ever still.
- **Particles**: 20–40 small glowing dots with fixed, seeded positions (no `Math.random()`), drifting slowly.
- **Scale beats**: count a number up, then show the comparison object beside it.
- **Music:** ambient synth, warm pads, slow (70–80 BPM), swelling at the twist and the takeaway. Silent fallback works fine because it's calm.
- Font: a rounded bold sans. If the renderer lacks one, use Montserrat 800 with rounded pills.

## Short version (60–120 s)
`claim 0–6 s → title 6–9 → question 9–15 → basics + analogy 15–55 → "But…" twist 55–70 → best answer 70–95 → quiet takeaway 95–110 → end card`.
One idea per scene, 3.5–5 s each, with the camera always moving.

Tested with a 108 s silent sample: "Where do AI thoughts go?", Koji's memory as claim → desk → frozen part → goldfish → writing it down.
Its generator is `starters/kurzgesagt-gen.py` (copy in as `gen.py`; it writes `index.html`). It holds the seeded stars, motes, iso tiles (stacked 1px shadows for thickness), the round-eyed blob, chapter pills, the network and the pull-back ending. Edit `gen.py`, not the HTML.
- The look comes from glow, gradients and constant drift, not detail. Sparse scenes still read as Kurzgesagt if every scene moves.
- Their art is far denser than ours. Close the gap with more small props per scene (2–3 more than feels needed), not bigger ones.
