# Known limitations

## Not verified (environment limits)

- **Windows installer not built or run in this environment.** The project was developed and tested on Linux with a virtual display. `npm run package:win` must be run on Windows (electron-builder needs Windows, or Wine on Linux, to produce the NSIS installer).
- **No Windows, touchscreen, speaker, sleep/wake, audio-device-change or soak testing yet.** See the procedure in TESTING.md.
- **Unsigned** installer unless a certificate is configured.
- Audio playback in automated tests ran on a headless audio stack; real-time timing accuracy on booth speakers is unverified.

## By design / out of initial scope

- **One booth = one database and one leaderboard.** There is no shared or live leaderboard across machines.
- **Windows x64 only** for production. macOS/Linux builds are not supported (the code is portable; no package has been tested there).
- No elimination, lives, negative points or streak multipliers.
- Curated song order only (no randomised packs). Answer *order* can be shuffled per session.
- No uploaded or custom animations; confetti is configurable but not authorable.
- No cloud services, accounts, telemetry, remote config or online updates. Updates are manual (offline installer).
- Audio formats: WAV, MP3, OGG, FLAC. AAC/M4A and WMA are not accepted.
- The operator dashboard has **no password**. Anyone who can press Ctrl+Shift+A or tap the top-left corner of the screen five times can open it and change content, settings or sessions. Use OS kiosk lockdown to keep the public out.
- App full screen is not OS kiosk security; follow the lockdown steps in DEPLOYMENT.md.

## Implementation notes

- Interface copy is English only (no translation system).
- The answer timer's `elapsedMs` is measured in the renderer with `performance.now()` (monotonic) and accepted by the main process within bounds; main recomputes outcome and points itself. A modified renderer could misreport its own reaction time; the renderer is part of the installed app, not a remote client.
- A session in progress cannot be resumed after an app restart (by design: a partly heard question is never replayed). The operator records it as interrupted or abandoned.
- Database schema rollbacks are manual (automatic pre-migration copies are provided).
- Media cleanup does not remove automatic safety backups; manage the `backups` folder manually.

- Display ids come from Windows and are not stable across reboots or re-plugging. A window whose saved
  display is missing falls back to the primary display; check **Displays** after changing monitors.
- The leaderboard display is a second fullscreen window on the same machine, not a network display.
  There is no way to drive a screen on another PC.
- Captions are clamped at the cut point, so a lyric line that straddles the cut is split: players hear
  and read the first part, and the remainder appears on the reveal screen.
- Theme readability warnings are heuristics. They catch unreadable text and near-identical
  correct/wrong colours, but they cannot judge how a colour will look on your booth's screen.
