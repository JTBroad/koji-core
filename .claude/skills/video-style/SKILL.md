---
name: video-style
description: >
  Creator styles for make-video: blueprints of how a YouTuber structures, paces, writes and draws their videos, with
  a tested starter composition each. Use when the user wants a video "in the style of" a creator, or a new creator
  style added. Styles live in styles/<creator>.md.
---

# Video Style

A style file is a **blueprint**: the creator's story arc as fill-in beats, their pacing, voice and visual language,
and how each maps onto `make-video` (HyperFrames visuals, ACE-Step music, no voiceover, no filmed footage).
Each tested style has a starter in `starters/`: copy it, plus `starters/package.json` and `hyperframes.json`, into a new project folder.

## Styles
| Creator | File | Translates best |
| --- | --- | --- |
| Mark Rober | `styles/mark-rober.md` · `starters/mark-rober.html` | Story arc, failure loop, flat-vector explainer scenes. Proven by a sample. |
| Kurzgesagt | `styles/kurzgesagt.md` · `starters/kurzgesagt-gen.py` | Nearly all of it: claim → basics → twist → quiet takeaway, glowing flat art. Proven by a sample. |
| Fireship | `styles/fireship.md` · `starters/fireship.html` | "100 Seconds" fully (editor + neon labels); Code Report partly (no memes). Proven by a sample. |

## Use a style
1. Read the style file, then the `make-video` skill.
2. Copy the starter. Write the beat sheet first: fill every beat of the style's arc for the topic, with a time range for each,
   before touching `index.html`. Put it in the composition's header comment, like the existing projects do.
3. Build it with `make-video`, holding to the style's pacing numbers and visual rules.
   Borrow the creator's structure and devices freely, but use their **catchphrases** sparingly: at most one or two
   per video, and only where the line earns it on its own. A tagline forced in reads as imitation, not style.
4. Done when every beat of the arc is on screen and a contact sheet reads as the creator at a glance.

## Add a creator
1. Run the `youtube-study` skill with the video-style lens. It ends in a `breakdown.md`.
2. Write `styles/<creator>.md` from the breakdown, in the shape of `styles/mark-rober.md`: arc, pacing, voice,
   visuals, how it maps to our stack, a short-form version. Add a row above.
3. Prove it: make one short sample with `make-video`, fix what the contact sheet shows, then save the composition
   as `starters/<creator>.html` and note what the sample taught in the style file.
