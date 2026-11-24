# Troubleshooting

Logs: `%APPDATA%\Complete the Hit\logs\app.log` (dashboard → Backup & maintenance → Open logs folder).

| Symptom | Likely cause | Fix |
|---|---|---|
| Booth shows **OPERATOR NEEDED — not ready** | No live pack; live pack's song count differs from “Songs per session”; a song file is missing | Dashboard → Overview lists the reasons. Fix content or settings, publish, **Make live**, then **Check again** |
| **NO SOUND** before round 1 | Speakers off, wrong Windows output device, device unplugged | Fix the device, then **TRY AGAIN** (needs a tap so Windows allows audio). Dashboard → Game settings → **Audio test** |
| Music plays but is silent | App music volume set to 0 | Game settings → Sound → Music volume |
| **SONG UNAVAILABLE** | Managed audio file deleted or damaged | Overview → Warnings → “Missing media”. Re-import the audio into a new draft version and publish; update the pack |
| **SAVE PROBLEM** | Disk full or the data folder became read-only | Free space / fix permissions, then **TRY AGAIN**. The answer is saved exactly once |
| **PLAY PAUSED** during games | The PC slept, the screen locked, or the audio device changed. Another window taking focus does **not** cause this any more | Apply the power settings in DEPLOYMENT.md. The operator chooses Continue (unranked) or End |
| **SESSION INTERRUPTED** after start-up | App was closed or crashed mid-game | Choose Keep or Mark abandoned. Check the log for the cause |
| Window cannot be closed | Protected exit in booth mode (by design) | Dashboard → Backup & maintenance → **Exit application** |
| Admin shortcut does nothing | Focus is in another window | Tap the game first, or use the 5-tap top-left corner gesture on the attract screen |
| Timing feels late on Bluetooth speakers | Bluetooth latency (100–300 ms) | Use wired/USB/HDMI audio |
| Long answers look cut off | More than two lines on the smallest screen | Shorten the answer (editor warns above 42 characters; max 60) |
| Leaderboard looks “reset” | A new competition started because pack/answer time/scoring changed | Dashboard → Leaderboards shows all past competitions |
| **Database cannot be opened** (error dialog at start) | Disk failure, file locked by antivirus/backup software, or database from a newer app version | Exclude `%APPDATA%\Complete the Hit` from real-time scanning; if the message says “newer than this app”, install the newer version or restore an older backup; otherwise follow “Manual recovery” in BACKUP_RESTORE.md |
| Installer warns “Windows protected your PC” | Unsigned installer | Expected unless signed; “More info → Run anyway”, or sign the build (DEPLOYMENT.md) |
| Second copy will not open | Single-instance lock (by design) | The running copy is focused instead |

| The game opened on the wrong monitor | The saved display was not found at start-up, so it fell back to the primary one | **Displays** → pick the right screen → **Save layout**. Check the monitor is on before the app starts |
| The leaderboard screen is covering the game | Both are assigned to the same display | **Displays** → give one of them a different screen |
| The leaderboard screen is blank or stale | It lost its connection to the main process | It retries by itself; **Displays → Re-apply now** reopens it |
| No captions during play | No `.srt` on that song, captions switched off, or the cues fall outside the listening section | Check **Songs → Captions** (the preview shows what will appear) and **Game settings → Captions** |
| Captions are out of step with the music | The file was timed against a different edit of the track | **Songs → Captions → Sync offset** |
| Text is hard to read after a theme change | A custom colour combination with too little contrast | **Theme & look** shows readability warnings; or press **Back to the default theme** |
| A round jumped to PLAY PAUSED | The machine slept, the screen locked, or audio failed. Minimising or switching windows no longer does this | Resume from the operator screen. If it happens repeatedly, check the power and sleep settings in DEPLOYMENT.md |
| Fullscreen or kiosk mode seems to do nothing | The app was started with `--windowed` or `CTH_WINDOWED=1`, which blocks both on purpose | Start it normally. In development they apply when you save the setting, not at start-up, so the dashboard is not buried |
| Kiosk mode is on and the dashboard will not come up | Ctrl+Shift+A has to go to the game window | Click the game window first, then press it. The dashboard opens above the kiosk window |
