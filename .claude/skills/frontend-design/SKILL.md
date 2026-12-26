---
name: frontend-design
description: Use when building or restyling a page or UI (an HTML page in pages/, or a screen in app/) so it looks designed, not generic.
---

# Frontend design

Trimmed from Anthropic's public frontend-design skill. Two targets, two sets of rules.

## Before coding (both)
Write down in one line each: **purpose** (who reads it, what for), **direction** (one clear tone, e.g. editorial,
terminal, soft, utilitarian), and **the one thing** someone should remember. Then commit to it. Restraint is a
direction too; when unsure, pick the simpler one (see "Keep It Simple" in `brain/soul.md`).

## `pages/` HTML: free to be distinctive
- One self-contained file: inline `<style>`, no build step, `<meta name="viewport">` set.
- **Type:** a deliberate pairing (display plus body). System fonts are fine if the page is built around them; don't
  pull in web fonts that need a network just to read a note.
- **Color:** CSS variables on `:root`; one dominant color plus one sharp accent. Check contrast. Support dark if cheap.
- **Motion:** CSS only, one orchestrated load or one hover idea. Respect `prefers-reduced-motion`.
- **Layout:** one column on a phone, wider only past ~700px via `max-width` or a media query. No horizontal scroll,
  tables and `pre` get `overflow:auto`, tap targets at least 44px, inputs 16px so iOS doesn't zoom.
- Interactive is welcome (the user likes it), as long as it still reads with JS off.

## `app/`: don't redesign
- Follow `app/src/styles/global.css`: its `.card`, `.btn`, `.input`, `.pill-*`, `.subhead` classes and stone/amber palette.
- Status pills keep the same words and colors everywhere: Working blue, Done green, Failed red, Waiting amber.
- 44px touch targets, one centered column, `text-base` on fields.
- New look? Add a class to `global.css` rather than one-off styles, then run `node app/up.mjs "<why>"`.

## Check
Open it at about 390px wide (phone) and again at desktop width. If it needs a long explanation, simplify it.
For a page in `pages/`, run `node .claude/skills/flatpack/shot.mjs pages/<slug>.html`: true 390px and 1000px shots
in `work/flatpack/`, plus a `WIDE` line for anything that overflows on a phone and an `ERROR` line for anything that
breaks in the app's page sandbox. Fix every line it prints before calling the page done. Don't use `msedge --headless --screenshot`
for phone checks: its window can't go below ~492px, so the shot looks cropped.
