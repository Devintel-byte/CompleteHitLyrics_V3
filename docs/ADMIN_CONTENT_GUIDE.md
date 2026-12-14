# Content guide (songs, timing, answers, packs)

## How content works

- A **song** has numbered **versions**. You edit a **draft**; **publishing** freezes it. Published versions can never be edited, so past sessions always show exactly what the player saw. To change a published song, use **Edit as new draft**, then publish again (the old version is archived but kept).
- A **pack** is an ordered list of round slots. Each slot points to an **exact published song version** and has its own warm-up message, intended difficulty and reveal setting. Packs are versioned the same way.
- The **live** pack is the one new sessions use. Sessions already running keep the content they started with.

## Add a song

1. **Songs → New song**. Enter the internal title and **Save draft**.
2. **Import audio…** and pick a WAV, MP3, OGG or FLAC file. It is checked (by content, not just the extension), copied into the app's managed storage, and its length is measured. The USB drive can be removed afterwards.
3. Set the three **timing markers** on the waveform:
   - **Listening start**: where playback begins.
   - **Cut point**: where the music stops and answers appear. Put it right before the missing lyric.
   - **Reveal end**: the end of the reveal that plays the missing lyric.
   Select a marker (click its box), then click the waveform; or type exact times as `m:ss.mmm` or seconds; nudge with ±10/±100 ms. **Zoom in** for precision. Use **Preview listening**, **Preview reveal** and **Preview full round** (listening, 1.5 s pause, reveal).
4. Enter **Answer A/B/C** and pick the correct one with the radio button. The **CORRECT** tag appears only in the dashboard; players never see it before answering. The preview shows how answers look on the smallest booth screen: up to two lines fit; long answers get a warning.
5. Fill **Song title**, **Artist**, genre, tags, difficulty, and the **approval** and **rights review** notes. Importing audio does not grant permission to use it.
6. **Save draft**, check the **Publish check** list, then **Publish**.

Publishing is refused when: audio is missing or unreadable; markers are not `0 ≤ start < cut < reveal end ≤ audio length`; any answer is blank or too long; two answers are the same after ignoring case, spaces and punctuation; no correct answer is chosen; or song title/artist is empty.

## Build a pack

1. **Packs → Create** with a name. It starts with one slot per "Songs per session" (default 5) in the order Easy, Easy, Medium, Hard, Hardest, with the default warm-up messages.
2. For each slot pick a published song version, adjust warm-up text (max 32 characters), difficulty, and whether title/artist show at the reveal. Reorder with the arrows. **Save draft**.
3. Validation must be clean: correct number of rounds, every slot filled with a published, valid version, no song used twice. A song whose difficulty differs from the slot gives a warning only.
4. **Publish**, then **Make live**.

**Several packs can be live at once.** Each player's game is then mixed round by round: round 1
comes from round 1 of a randomly chosen live pack, round 2 from round 2 of another random pick, and
so on. The packs' easy-to-hard order is kept, and a song is never played twice in one game when
another live pack offers a different one. Every live pack needs the same number of rounds as
**Songs per session**; if any live pack is broken, the booth stops taking players and says which one.
Making a newer version of a pack live replaces its older version. **Take off live** removes a pack
from the mix; games already running are not affected.

When you publish a new version of a song, existing packs still use the old version until you create a new pack draft and select the new version.

## Moving packs between booths

**Export.** Packs → open a published pack → **Export…** writes a `.cthpack` file containing the pack,
its songs, their captions and the audio.

**Import.** Packs → **Import pack…**, then choose what should happen:

- **Add as a new pack** — the songs join your library and the pack arrives as a draft. Nothing you
  already have changes. This is the right choice for content from another booth.
- **Merge into a pack I already have** — the package's rounds are appended to a **new draft version**
  of the pack you pick. The published version keeps running until you publish the draft, so a merge
  can never disturb a live event. Songs already in your library (same audio, same title) are reused
  rather than duplicated.

A pack holds at most 10 rounds. If a merge would exceed that, it is refused before anything is
written, and the message tells you how many rounds each side has.

Everything in a package is validated first — manifest, checksums, file types, and every song's
publish rules. If any part is invalid, nothing at all is imported.

After a merge, open the draft and put the rounds in the order you want. Remember that the number of
rounds has to match **Songs per session** in Gameplay before the pack can go live.

## Captions

**Songs → open a song → Captions** takes an optional `.srt` file. Captions are clamped at the cut
point, so they can never reveal the missing lyric; the panel shows you exactly which lines fall
before the cut and which fall after. Use the sync offset if the file was timed against a different
edit of the track. Captions are part of the song version, so publishing freezes them.

Caption size, height, the global on/off switch and whether the missing lyric shows on the reveal
screen all live in **Game settings → Captions**.

## Disable, delete and clean up

Every song in the library has **Disable** and **Delete** actions, both in the row of the song list and inside the song editor.

- **Disable** takes a song out of circulation: it cannot be added to new packs and cannot go live. Nothing already published or played changes, and the song keeps all of its versions. Disabled songs show the `archived` status and are found with the **Status → archived** filter.
- **Enable** puts a disabled song back into use. It appears in place of Disable once a song is disabled.
- **Delete** removes a song and all of its versions permanently. You must type `DELETE` to confirm, and it cannot be undone.

Deleting is deliberately restricted so that history is never rewritten. A song **cannot** be deleted once it is referenced by any pack (draft or published) or has been played in any recorded session; the app refuses and lists the reason. Disable those songs instead. In practice this means: delete is for songs added by mistake or never used, disable is for songs that have had a life.

- **Delete draft** (in the editor) removes a single unpublished draft version and leaves published versions alone.
- Packs are archived rather than deleted, so a pack a player has played can always be traced.
- **Backup & maintenance → Media cleanup → Scan** lists audio/images that nothing references (no version of any status and no branding); only those can be deleted. Run it after deleting songs to reclaim the audio files.

To clear an entire booth before it goes into production — demo content and every session — see "Re-using a machine" in [DEPLOYMENT.md](DEPLOYMENT.md).

## Branding and copy

**Branding & copy**: logo and background image (PNG/JPEG/WebP ≤ 8 MB, scaled to fit), primary and accent colours, attract heading/subheading, PLAY label, feedback words, results heading, default warm-up messages, and performance titles (e.g. 5 correct → HITMAKER). Lengths are limited so text cannot break the layout.

## Moving content between booths

Packs → open a published pack → **Export package…** creates a `.cthpack` file with the pack, its songs and audio. On the other booth: **Backup & maintenance → Import content package…**. The whole package is validated (manifest, checksums, file types, sizes, every song's publish rules) before anything changes. Songs arrive as new published songs; audio already present is reused; the pack arrives as a **draft** so you can review it, publish it and make it live. If anything is invalid, nothing is imported.
