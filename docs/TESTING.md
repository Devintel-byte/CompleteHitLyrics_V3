# Testing

## Automated suites

| Suite | Command | What it runs against |
|---|---|---|
| Unit (50) | `npm run test:unit` | Pure rules and the XState machine with fake timers, fake audio and a fake API |
| Integration (38) | `npm run test:integration` | Real services + real SQLite in temp folders |
| End-to-end (16) | `npm run test:e2e` (Linux: `xvfb-run -a npm run test:e2e`) | The real Electron app (built bundle), plus the packaged build if `npm run package:dir` was run |

E2E tests prepare a data folder through the real services with **short timings** (0.5 s warm-up, 1-step countdown, 0.8 s listening, 3 s answers) so a full five-song session takes about 15 s. Production defaults are checked by unit and integration tests and must be verified in real time on the booth (below).

## Requirement coverage

| Requirement | Covered by |
|---|---|
| Scoring formula, deadline boundaries, clamping, max score | unit `rules.test.ts` |
| Remaining-time display from deadline | unit `rules.test.ts` |
| State transitions, every phase in order | unit `machine.test.ts`; e2e “full five-song session” |
| Timer starts when options are interactive | unit `machine.test.ts` |
| Input locking, duplicate input, late callbacks | unit `machine.test.ts`; e2e “rapid repeated taps” |
| Question / pack validation | unit `rules.test.ts`; integration `content.test.ts`; e2e “invalid content cannot be published” |
| Leaderboard ranking & shared ranks | unit + integration |
| Nickname validation (blank, control/bidi chars, grapheme length) | unit; e2e layout (truncation) |
| Import validation, zip-slip, tampering | integration `backup.test.ts` |
| Session creation, round persistence, rollback, duplicate-save prevention, completion | integration `sessions.test.ts`, `backup.test.ts` |
| Settings snapshots / changes affect new sessions only | integration; e2e “settings changes apply to new sessions only” |
| Content version preservation | integration; e2e “valid edit publishes as a new version” |
| Media import (copy, checksum dedupe, type sniffing) | integration `content.test.ts` |
| Backup and restore (incl. failure keeps working state) | integration `backup.test.ts` |
| Database migrations (fresh, idempotent, newer-version refusal) | integration `backup.test.ts` |
| Interrupted-session recovery | integration; e2e “killed app leaves a recoverable session” |
| E2E 1–5 full session / all correct / incorrect / timeouts / mixed | e2e `gameplay.spec.ts` |
| E2E 6–7 rapid taps, keyboard answers | e2e |
| E2E 8 missing audio | e2e “missing audio blocks play”; unit asset error |
| E2E 9 invalid admin content | e2e `admin.spec.ts` |
| E2E 10 changes affect new sessions only | e2e `admin.spec.ts` |
| E2E 11 results idle reset | e2e |
| E2E 12 dashboard opens with no password, and no credential tables remain | e2e `admin.spec.ts` |
| E2E 13 application interruption (SIGKILL + relaunch) | e2e |
| E2E 14 duplicate nicknames | e2e; integration |
| E2E 15 competition leaderboard isolation | integration; e2e (new competition on settings change) |
| E2E 16 content publication | e2e |
| E2E 17 confetti settings | e2e (enabled/disabled) |
| E2E 18 recovery from a failed save | **unit** (machine retry, idempotent) + integration (idempotent submit). Not reproduced in e2e because forcing a real disk-write failure is not portable |
| Layout: long nicknames, long answers, small heights, no horizontal scroll | e2e `layout.spec.ts` at 1024×600, 1280×720, 1920×1080 |
| Packaged app (asar, native SQLite, fullscreen) | e2e `packaged.spec.ts` (Linux package verified; run on Windows after `npm run package:dir`) |

## Captions, displays and theming

| Concern | Covered by |
|---|---|
| SubRip parsing: BOM, CRLF, dotted milliseconds, missing sequence numbers, markup, overlaps, out-of-order and unusable blocks | unit `captions.test.ts` |
| Captions never reach the renderer with text at or past the cut point, including a cue that straddles the cut and with a sync offset applied | unit `captions.test.ts`; also asserted through the real services |
| Caption validation against a song's timing markers | unit `captions.test.ts` |
| Theme token derivation: readable ink on every accent, legible dim text, light/dark mode detection, shape values | unit `theme.test.ts` |
| Every shipped preset is readable and schema-valid | unit `theme.test.ts` |

Not automated, and worth checking by eye on the booth hardware:

- Each theme preset on the actual booth screen, at the booth's brightness, from where players stand.
- Captions at the smallest supported resolution with the longest lyric lines in your content.
- The leaderboard display on the real second monitor, read from where the audience will stand.
- Unplugging and re-plugging the second monitor mid-event, then **Displays → Re-apply now**.

## Hardware and offline verification (must be done on the booth machine)

Not automated and **not yet performed**. Record results, date, machine and app version.

1. **Clean install**: fresh Windows user, run the installer, first launch shows an empty library and NOT READY, and Ctrl+Shift+A opens the dashboard directly.
2. **Offline**: disable Wi-Fi and unplug Ethernet *before* launching; play 3 full sessions; open every dashboard section; create and restore a backup.
3. **Touchscreen**: every button by finger, including the on-screen keyboard; rapid double taps on answers record one answer; edge swipes do not leave the app (with kiosk settings applied).
4. **Display scaling**: 100%, 125%, 150% (and 200% on 4K): nothing clipped; no horizontal scrolling.
5. **Speakers / timing**: use a test pack of your own content at default settings. With a phone camera at 240 fps, film screen + speaker: the answer buttons should appear within ~50 ms of the music stopping at the cut point; the reveal should start immediately after answering. Check 10 rounds. Also verify with the timeline editor preview that the cut lands exactly before the lyric for your real content.
6. **Answer timer accuracy**: film the countdown ring for a timeout round: 5.0 s ± 0.1 s from options appearing to “TIME’S UP”.
7. **Focus and minimising**: during LISTENING press the Windows key, click another window, and minimise and restore the booth. Play must carry on untouched every time, with no PLAY PAUSED. Then lock the screen (Win+L) during a round: that one *should* show PLAY PAUSED.
8. **Sleep/wake**: start a round, sleep the PC, wake it: PLAY PAUSED (or recovery at start-up if Windows restarted the app).
9. **Audio-device change**: unplug/replug USB/HDMI audio during LISTENING: PLAY PAUSED; after reconnecting, the Audio test plays and the next session works.
10. **Forced termination**: End task in Task Manager mid-round; relaunch: SESSION INTERRUPTED with correct saved-round count.
11. **Repeated sessions / soak**: run 200 sessions or 8 hours continuously (an auto-clicker on the touch layer is fine). Watch memory in Task Manager: it should plateau (decoded audio is capped at 4 buffers and released between players). Logs should show no errors.
12. **Disk full**: fill the disk to < 50 MB free, play a round: SAVE PROBLEM appears; free space, TRY AGAIN: the round saves once.
