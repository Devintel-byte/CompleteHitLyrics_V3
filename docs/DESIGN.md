# Design system — "Backstage Pass"

What the design is for, and why it looks the way it does. Read this before changing the look of
anything, so the three windows keep speaking with one voice.

## The subject

An offline touchscreen quiz booth that travels to live events. A player hears a few seconds of a
song, **the music cuts** at a missing lyric, three answers appear, and they have seconds to choose.
A crowd watches a leaderboard on a screen beside the booth. One operator runs the whole thing from a
dashboard on the same machine.

Two audiences, with opposite needs:

| | Players and crowd | Operator |
|---|---|---|
| Distance | 1–5 metres, glancing | Arm's length, concentrating |
| Conditions | Loud, bright, excited, 5 seconds to decide | Quiet moment before doors open, or a hurry mid-event |
| Needs | Impact, one obvious choice | Density, precision, no hesitation |

So the booth is a stage and the dashboard is a console. They share a palette, a type system and a
button, and almost nothing else.

## The concept

**Backstage Pass** — the vernacular of event tickets and stage equipment. Flat screen-printed
colour, hard-edged shadows, ticket-stub panels, chunky pressable controls.

The recurring structural device is **the cut**: a segmented bar showing listen → CUT → reveal. It is
the product's core idea and its core data model, so it earns its place as decoration-free structure.
It appears on the listening screen, in the song timeline editor, and as the rule that separates
sections of the dashboard.

### What this replaces, and why

The previous look was dark purple with amber, blurred colour blobs, frosted-glass cards, a gradient
headline and an icon in every card title. Every one of those is a default rather than a decision,
and together they read as generic. The ticket-and-console language is specific to where this
product physically lives.

## Colour

Taken from the Moving Surface brand (maroon `#800000`, scarlet `#FF2400`) rather than invented.

| Token | Value | Job |
|---|---|---|
| `ink` | `#140A0A` | Warm near-black. Brown-biased, never blue-black |
| `oxblood` | `#3D1113` | Panel and field colour — the brand maroon, darkened |
| `bone` | `#F4EDE2` | Text. Warm off-white, never pure white |
| `gold` | `#F0B429` | The action colour: primary buttons, scores, what the eye lands on |
| `jade` | `#1FA37A` | Correct |
| `scarlet` | `#FF2400` | Wrong, and the brand accent |

The brand reds are the **field**; gold is the **action**. That ordering is what keeps the palette
from collapsing into "dark app with one bright accent".

Only eight colours are ever chosen by hand (see **Theme & look**). Dim text, borders, hover states
and the readable ink on coloured buttons are derived from them, so no theme can produce unreadable
text.

## Type

| Role | Face | Setting |
|---|---|---|
| Display | **Archivo Variable** | `wdth` 112–125, `wght` 800–900 |
| Text and UI | **Schibsted Grotesk Variable** | `wght` 400–700 |

Archivo is set **wide and heavy** — a scoreboard silhouette. This is deliberately the opposite of
the condensed-Impact look (Anton, Oswald, Bebas) that is the stock choice for anything loud, and it
reads better at a glance across a room than condensed type does.

Figures are tabular anywhere numbers are compared: scores, ranks, timers, table columns.

## Structure

- **Ticket stubs.** Panels have one clipped corner and a flat fill. No frosted glass, no soft grey
  shadow, no gradient washes.
- **Hard shadows.** Offset, zero blur, in a darker tone of the surface. Controls collapse onto the
  shadow when pressed, so they feel physical.
- **Cards are earned.** Rounded panels are for things that really are cards: theme swatches, display
  sketches, leaderboard stubs. Everything else is a band with a stub header and a rule.
- **Alignment.** The dashboard is left-aligned throughout. The booth is centred, because it is a
  stage.

## Motion

One orchestrated moment: **the cut**. Everything else responds to a person's action — a press, an
open, a confirm. No entrance animations on load, no hover lift on every card. All of it collapses to
nothing under `prefers-reduced-motion` or the operator's reduced-motion setting.

## Things deliberately avoided

These are the tells of templated design, and each one was present in the previous version:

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
