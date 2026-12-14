# Design system — Fuze Festival

What the design is for, and why it looks the way it does. Read this before changing the look of
anything, so the three windows keep speaking with one voice.

## The subject

An offline touchscreen quiz booth that travels to live events. A player hears a few seconds of a
song, **the music cuts** at a missing lyric, three answers appear, and they have seconds to choose.
A crowd gathers around the booth. One operator runs the whole thing from a
dashboard on the same machine.

This edition is branded for **Fuze Festival** (the event), sponsored by **Stanbic IBTC Pension
Managers**. The artwork lives in `src/renderer/src/assets/brand/` and is referenced only through
`src/renderer/src/lib/brand.ts`.

Two audiences, with opposite needs:

| | Players and crowd | Operator |
|---|---|---|
| Distance | 1–5 metres, glancing | Arm's length, concentrating |
| Conditions | Loud, bright, excited, 5 seconds to decide | Quiet moment before doors open, or a hurry mid-event |
| Needs | Impact, one obvious choice | Density, precision, no hesitation |

So the booth is a stage and the dashboard is a console. They share a palette, a type system and a
button, and almost nothing else.

## The concept

**The lean.** The Fuze wordmark is built from parallelograms leaning forward, about 27° off
vertical, and the stage artwork repeats that slant in its light bands. That slant is the one device
the interface spends its boldness on:

- Buttons, answer cards and HUD chips lean at `--lean` (−12°), a
  gentler share of the logo's angle, because they carry text.
- Thin marks lean at the logo's full `--lean-hard` (−27°): the round ticks, the equaliser bars and
  the cut marker.
- The fill is drawn on a skewed `::before`, so text stays upright and focus rings, fills and pressed
  states follow the slanted shape.

**The cut** is still the product's structural idea: a track that runs and stops dead at a leaning
sky-blue marker, on the attract poster and the listening screen.

### Two scenes

| Scene | When | Background | Logos |
|---|---|---|---|
| **Photo** | A player's run, from loading the first song to the final save | The festival stage artwork at full strength | Already in the artwork: Fuze top-left, Stanbic bottom-right. Layouts keep both corners clear; nothing is added |
| **Field** | Attract, name entry, instructions, results, operator and error screens | A navy gradient warming to Fuze blue bottom-right, crossed by three leaning light bands drawn from the artwork | Placed explicitly in the same corners: the Fuze mark top-left (the attract poster uses it as its hero instead) and a "Sponsored by" Stanbic lockup bottom-right |

In the photo scene the HUD sits top-right, level with the Fuze mark. Answers start below 23vh, where
the mark ends, the timer sits mid-right above the sponsor lockup, and on the reveal the missing
lyric takes the timer's place.

## Colour

Sampled from the festival artwork. This is the **Fuze Festival** preset, the default theme.

| Token | Value | Job |
|---|---|---|
| `bg` | `#040B2A` | Night navy: the artwork's top-left |
| `surface` | `#0B1D5C` | Panels, keys, chips |
| `ink` | `#FFFFFF` | Text and the timer ring. The logo is white on blue, so the type is too |
| `primary` | `#0051FF` | Fuze blue, exactly the logo's. The action colour |
| `accent` / `hot` | `#6FB2FF` | Sky blue from the Stanbic shield: the cut marker, focus, the current round |
| `correct` | `#19D9A0` | Correct |
| `wrong` | `#FF4A68` | Wrong, and the last two seconds of the timer |

**Fuze blue is a fill, never text.** At 3.4:1 on navy it is too dark to read as type, but as a
button, the score chip, the answer-number keys or the leader slab it carries white text at full
contrast. Scores and big numbers are white.

Answer cards are white with the theme's darkest navy as ink, so the three choices are the
brightest thing on the stage.

Only eight colours are ever chosen by hand (see **Theme & look**). Dim text, borders, hover states,
answer-card colours and the readable ink on coloured buttons are derived from them, so no theme can
produce unreadable text. The older presets (Backstage, Afterparty…) remain available.

## Type

| Role | Face | Setting |
|---|---|---|
| Headlines, scores, the big call to action | **Benton Sans Black** (900) | Capitals, a touch of letter-spacing |
| Buttons, chips, answer numbers | **Benton Sans Bold** (700) | Buttons and small labels in spaced capitals |
| Answers, the name field, keys | **Benton Sans Medium** (600) | Sentence case |
| Body, subtitles, captions | **Benton Sans Book / Regular** (400–500) | Sentence case, comfortable line height |

One family everywhere, loaded from `assets/fonts/bentonsans` by `src/renderer/src/styles/fonts.css`.
Hierarchy comes from size and weight, never a second face. Only the six weights above are loaded, and
`font-synthesis: none` stops the browser faking bold or italic. The lean lives in the shapes (buttons,
cards, ticks), not the type, so the letters stay upright and easy to read at a glance.

The supplied files cover Western European Latin. Characters outside it, such as ₦ or Yoruba
dot-under letters (ẹ ọ ṣ), fall back to Segoe UI.

On the answer and reveal screens every size is capped by the screen height as well as the type unit,
so the prompt, the three answers and the song title always fit below the Fuze mark. A long song title
ends in an ellipsis instead of pushing off the screen.

Figures are tabular anywhere numbers are compared: scores, timers, table columns.

## Structure

- **Leaning surfaces, flat fills.** No offset shadows, no frosted glass. Translucent navy behind
  chips and captions keeps them legible on the artwork.
- **One glow.** The single call to action on a screen (PLAY, LET'S GO, NEXT PLAYER) carries a
  soft blue glow, like a stage light. Nothing else does.
- **Pressing** scales a control down slightly and darkens its fill.
- **Alignment.** The dashboard is left-aligned throughout. The booth is centred, because it is a
  stage, except the answer screens, which read left to right with the timer beside them.

## Motion

One orchestrated moment: **the cut**. Everything else responds to a person's action: a press, an
open, a confirm. No entrance animations on load, no hover lift on every card. All of it collapses to
nothing under `prefers-reduced-motion` or the operator's reduced-motion setting.

## Things deliberately avoided

These are the tells of templated design, kept out of every window:

- Tracked-out ALL-CAPS eyebrow labels above headings
- An icon in every card title
- Gradient-filled headline text
- Meta strings joined with middle dots (`A · B · C`)
- Frosted glass and blurred colour blobs
- One border-radius and one soft shadow on everything regardless of hierarchy
- `01 / 02 / 03` numbered markers on content that is not a sequence

## Components

Interactive primitives come from **Radix UI** — unstyled and accessible — and are skinned with the
tokens above. Nothing is used with stock styling.

Icons come from **Phosphor**, one set across all three windows, using the `fill` and `bold` weights
where something has to read at a distance (trophies, medals, status marks). Typographic characters
are never used as icons. Every icon is `aria-hidden`: it decorates a label, it never replaces one.

Native elements are kept where they are genuinely better: `<input type="range">` for the theme
sliders, and a native checkbox for the correct-answer picker. Both are also what the end-to-end
tests drive.
