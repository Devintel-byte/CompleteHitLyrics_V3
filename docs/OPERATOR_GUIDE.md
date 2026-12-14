# Operator guide

## Daily routine

1. Power on. The app starts full screen on the **COMPLETE THE HIT** attract screen.
2. Press **Ctrl+Shift+A** (keyboard) or tap the **top-left corner 5 times quickly** (touch). The dashboard opens immediately.
3. On **Overview**, check: **● READY**, no warnings, live pack is the one you expect. Use **Audio test**.
4. Press **LAUNCH GAME**. The dashboard closes; players can start.
5. At the end of the day: dashboard → **Backup & maintenance → Create backup** onto a USB drive, then **Exit application** (or leave running).

The dashboard is **not** password protected: anyone who can reach the keyboard or the top-left corner of the screen can open it. The hidden entry points are obscurity, not security. On a booth left unattended in public, the protection has to come from the operating system — see the kiosk lockdown section of [DEPLOYMENT.md](DEPLOYMENT.md).

## What players see

Attract → name (on-screen keyboard; any nickname up to 16 characters, duplicates allowed) → instructions → for each of 5 rounds: warm-up message (no count-in), **LISTEN…**, **COMPLETE IT** with three answers and a timer, then **CORRECT!**, **NOT QUITE** or **TIME'S UP** with the lyric reveal → results with score, correct count and rank → **NEXT PLAYER**. Results reset automatically after 20 seconds.

## Operator screens on the booth

These appear on the player screen. The choices are offered directly, with no PIN.

| Screen | Why | Choices |
|---|---|---|
| **OPERATOR NEEDED — The game is not ready** | No live pack, or the live pack has missing/invalid content (e.g. a song file was deleted) | **Open dashboard** to fix; **Check again** after fixing |
| **SESSION INTERRUPTED** (at start-up) | The app closed or crashed during a session | **Keep as interrupted** (default) or **Mark abandoned**. Saved rounds are kept. The session is never ranked and never replayed |
| **PLAY PAUSED** | The machine slept, the screen locked, or audio failed while a song was playing or answers were open. Minimising the booth or switching to another window does **not** cause this | **Continue (unranked)** skips the interrupted song and finishes the session without ranking; **End session**; **End & open dashboard** |
| **OPERATOR ACCESS** | Someone pressed the admin shortcut during a game | **End session & open dashboard** (session becomes unranked) or **Back to game** |

An interrupted round is recorded as *interrupted*, not as a wrong answer. Players cannot pause to gain time.

## Player-facing error screens

| Screen | Meaning | What to do |
|---|---|---|
| **NO SOUND** | Audio could not start | Check speakers/volume/Windows output device, then **TRY AGAIN** |
| **SONG UNAVAILABLE** | A song file could not be loaded or decoded | **TRY AGAIN**; if it repeats, **END** and check Overview warnings |
| **SAVE PROBLEM** | The result could not be written (disk full, permissions) | Free disk space, then **TRY AGAIN**: the same answer is saved once, never twice |

## Sessions, leaderboards and competitions

- **Sessions**: search by nickname or ID, filter by date and status, open a session to see every round (options in the order shown, the pick, the correct answer, time and points). **Export CSV** for spreadsheets (formula injection is neutralised). You can **exclude** a session from rankings with a reason.
- **Leaderboards**: ranking is score → more correct answers → lower total answer time (timeouts count as the full answer time). Exact ties share a rank. Only completed, non-excluded sessions appear.
- A **competition** freezes pack version, answer time and scoring. Changing any of those starts a new competition automatically, so results are always comparable. Start one manually with a name for each event. Each booth machine has its own independent leaderboard; there is no shared leaderboard across machines.

## Changing settings

Game settings and branding apply **to new sessions only**; a game in progress keeps its rules. If you change "Songs per session", the live pack must have the same number of rounds or the booth will show "not ready".

## Logs

Dashboard → Backup & maintenance → **Open logs folder** (`%APPDATA%\Complete the Hit\logs`). Logs rotate at 1 MB (5 files kept) and are never sent anywhere.

## Choosing which screen shows what

**Displays** in the dashboard lists every monitor Windows reports, with a sketch of each one and a
badge showing what is on it.

- **Game window** — pick the display the booth screen uses, and whether it runs fullscreen there.
  Applied when you save, and again every time the app starts.
- **Leaderboard display** — switch on a dedicated fullscreen leaderboard for a public-facing screen.
  It opens on the display you choose and stays there all event, refreshing the instant a player
  finishes as well as on a timer. It has no controls on it and never takes focus from the booth, so a
  player cannot interfere with it.
- **Re-apply now** repositions both windows without saving anything, which is the quickest fix after
  someone unplugs a monitor.
- **Fill the screen** runs the game full screen on its monitor, with no window border.
- **Kiosk mode** goes further: no title bar, no window controls, and no ordinary way out. Use it for
  a booth the public can reach. **Ctrl+Shift+A** still brings this dashboard up over the top of it.

Kiosk mode locks the *application*, not Windows: somebody at the keyboard can still get to the
desktop. For an unattended booth, apply the operating-system lockdown in
[DEPLOYMENT.md](DEPLOYMENT.md) as well. A run started with `--windowed` ignores fullscreen and kiosk
so a development session can never take over your desktop.

Display numbers come from Windows and are not guaranteed to survive a reboot or a monitor being moved
to a different port. When a saved monitor is missing, that window opens on the primary display and the
Displays page says so, so you can pick the screen you want and save to settle it. If the display you saved is missing when the app starts, that window falls back
to the primary display rather than opening somewhere you cannot see it. Check **Displays** after any
change to the monitor setup.

Setting the game and the leaderboard to the same display is allowed but warned about: the leaderboard
will cover the game.

## Captions

A song can carry a SubRip (`.srt`) caption file so the lyric appears along the bottom of the screen
while the music plays. Add one in the song editor: **Songs → open a song → Captions → Import .srt…**

- Captions are **always cut off at the cut point**, so they cannot show the missing lyric. The editor
  previews this split for you: "During listening" is what players read, "After the cut" is the answer
  and is only ever used on the reveal screen.
- **Sync offset** shifts every line earlier or later, for a caption file timed against a different
  edit of the track. The preview updates as you drag it.
- Captions belong to the song **version**, so a published song's captions are frozen with the rest of
  it and past sessions can always be reproduced exactly.
- Global switches live in **Game settings → Captions**: turn captions off entirely, choose whether the
  missing lyric also shows on the reveal screen, and set the caption size and height.
- A song with no caption file simply shows nothing. Nothing else about it changes.

Importing a caption file does **not** grant any right to display those lyrics. Record the rights
review in the song's notes, exactly as for the audio.

## Theme and look

**Theme & look** changes the colours, type and feel of the whole application.

- **Presets** set every colour at once; each one is previewed as a miniature booth screen.
- Editing any colour switches the theme to **Custom**. You choose eight colours; everything else
  (dim text, borders, hairlines, and the readable colour of text on coloured buttons) is worked out
  from them, so a theme cannot end up with invisible text.
- **Text size**, **text weight** and **corner roundness** apply everywhere, booth included.
- Readability warnings appear under the colours if a combination is likely to be hard to read. They
  are advice, not a block.
- **Use this theme for the dashboard too** is on by default. Switch it off to keep the dashboard dark
  while the booth uses your colours.

The theme applies to the booth screen, the leaderboard display and the dashboard. Saving updates
every open window at once.

### Fuze Festival branding

The booth ships branded for **Fuze Festival**, sponsored by **Stanbic IBTC Pension Managers**:

- **Fuze Festival** is the default preset (night navy and Fuze blue). A booth whose settings were
  saved before this branding still has its old theme: choose **Fuze Festival** under Theme and save.
- During a player's run the screen shows the festival stage artwork, which already carries the Fuze
  mark (top-left) and the Stanbic lockup (bottom-right). Every other screen, and the leaderboard
  display, shows the Fuze logo and a "Sponsored by" Stanbic lockup in the same corners.
- A logo or background chosen under **Logo & words** replaces the Fuze logo on the attract screen and
  the stage artwork during play. The sponsor lockup always stays.
