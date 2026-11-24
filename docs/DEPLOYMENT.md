# Deployment

## Supported environment

| Item | Supported / assumed |
|---|---|
| Operating system | **Windows 10 22H2 (x64) and Windows 11 (x64)**. Windows on ARM, macOS and Linux are not supported for production (not packaged or tested). |
| Display | Landscape, 16:9 or 16:10. Tested layouts: 1024×600 (minimum), 1280×720, 1920×1080; designed to scale to 3840×2160. Windows display scaling 100–200%. Portrait is not supported. |
| Input | Touchscreen (single touch is enough), mouse, physical keyboard |
| CPU / RAM | Dual-core x64, 4 GB RAM minimum; 8 GB recommended |
| Disk | 500 MB for the app plus your media and backups (SSD recommended) |
| Audio | Any Windows output device (built-in, USB, HDMI). Use a wired output for timing accuracy; Bluetooth adds latency |
| Audio formats | WAV (PCM), MP3, OGG (Vorbis/Opus), FLAC. Up to 150 MB per file. Not supported: AAC/M4A, WMA |
| Images | PNG, JPEG, WebP, up to 8 MB |
| Network | **None required.** Wi-Fi/Ethernet can be disabled |

## Building the installer (on Windows)

1. Install Node.js 22 LTS (22.12 or later) and Git.
2. In the project folder: `npm ci` (needs internet once), then `npm run check` (optional; e2e tests need a desktop session).
3. `npm run package:win` → `release\1.0.0\Complete-the-Hit-Setup-1.0.0.exe`.

Native dependencies: `better-sqlite3` v13 ships prebuilt Node-API binaries (including `win32-x64`) that work with every Electron version, so electron-builder's rebuild is disabled (`npmRebuild: false`). If you change to an older better-sqlite3 that requires compilation, enable `npmRebuild`, install the Visual Studio Build Tools (Desktop C++), and run `npx electron-rebuild -f -w better-sqlite3`.

### Code signing

The installer is **unsigned** unless you configure signing; Windows SmartScreen will then warn on install. To sign, set `CSC_LINK` (path to the .pfx) and `CSC_KEY_PASSWORD` before `npm run package:win`, or configure `win.azureSignOptions` for Azure Trusted Signing in `electron-builder.yml`. Do not describe an unsigned build as signed.

## Installing on the booth machine

1. Copy the installer by USB and run it as an administrator. It installs per machine to `C:\Program Files\Complete the Hit`.
2. Launch **Complete the Hit**. On first launch it creates its data folder and opens full screen. The app ships with no content, so it will report NOT READY until a pack is live.
3. Press **Ctrl+Shift+A** to open the dashboard, then import your content, publish a pack, make it live, and **create a backup**.

Data location: `%APPDATA%\Complete the Hit\` (database in `data\`, media in `media\`, logs in `logs\`, automatic safety backups in `backups\`). Uninstalling or updating never deletes this folder.

## Kiosk lockdown (important)

The app's full-screen booth mode is **not** OS security. It blocks reload/devtools shortcuts, re-enters full screen and refuses window close, but Windows key, Ctrl+Alt+Del, Alt+Tab, edge swipes and touch gestures still reach Windows. For a public booth, also:

1. Create a dedicated **standard (non-admin) local user**, e.g. `booth`.
2. Prefer **Windows Assigned Access / kiosk mode** (Settings → Accounts → Other users → Set up a kiosk). Assigned Access supports single-app kiosks only for UWP/Edge on some editions; for a Win32 app use **Shell Launcher** (Windows 10/11 Enterprise/Education/IoT) to make `Complete the Hit.exe` the shell for the `booth` user. On Pro, use the auto-launch steps below plus Group Policy restrictions.
3. Group Policy for the `booth` user (gpedit.msc / local policy): disable Task Manager, remove Lock/Sign out/Change password from Ctrl+Alt+Del, disable the Windows key hotkeys (`Turn off Windows Key hotkeys`), hide the taskbar/notification area, and disable edge swipes (`Allow edge swipe` = Disabled).
4. Power: set sleep to **Never** and screen-off to Never while on mains; disable Windows Update active hours restarts during events; disable notifications (Focus Assist / Do Not Disturb).
5. Disable on-screen keyboard auto-invocation if it appears (the app has its own keyboard).
6. Physically secure the PC, its USB ports and power button.

### Auto-launch at sign-in (Windows 10/11 Pro)

1. Enable automatic sign-in for the `booth` user (Sysinternals Autologon, or `netplwiz`).
2. Press Win+R → `shell:startup` while signed in as `booth`, and add a shortcut to `C:\Program Files\Complete the Hit\Complete the Hit.exe`.
3. Optional watchdog: Task Scheduler → task "at log on" for `booth`, action = the exe, "If the task fails, restart every 1 minute". The app is single-instance, so extra launches just focus the running window.

## Updating (offline)

1. Open the dashboard → Backup & maintenance → **Create backup** to a USB drive.
2. Exit via the dashboard, run the new installer (same install path). Data in `%APPDATA%\Complete the Hit` is preserved.
3. On first start, if the database schema changes, the app **automatically copies the database** to `backups\auto-before-migration-…sqlite` before migrating. If startup fails, see TROUBLESHOOTING.md → "Database cannot be opened".

Downgrading is refused if the database was migrated by a newer version: restore a backup made by the older version instead.

## Deployment checklist

- [ ] Installer built on Windows from a clean `npm ci`; version number checked (dashboard Overview shows it)
- [ ] Signed (or the unsigned status accepted and noted)
- [ ] Booth user created; kiosk/Shell Launcher or auto-launch + Group Policy applied
- [ ] Sleep, screen-off, updates and notifications disabled
- [ ] Kiosk lockdown applied (the dashboard has no password, so this is the only thing keeping the public out of it)
- [ ] Event content imported, all songs published, rights review notes filled
- [ ] Pack published and **made live**; Overview shows **READY** with no warnings
- [ ] Audio test from dashboard; listening/cut/reveal timing checked on the real speakers
- [ ] Touch calibration and display scaling checked; full session played by touch
- [ ] Wi-Fi and Ethernet disabled; full session played offline
- [ ] Backup created and test-restored on a spare machine
- [ ] Hardware verification in TESTING.md completed and signed off

## Re-using a machine that was used for rehearsal or demos

A machine that has already been played on carries that history in its data folder: songs, packs, sessions and the leaderboard. Before it goes in front of the public, clear it:

```bash
node scripts/reset-for-production.mjs --history --demo --dry-run   # review first
node scripts/reset-for-production.mjs --history --demo             # then run it
```

`--history` removes every session, recorded round and competition (the whole leaderboard). `--demo` removes songs tagged `demo` and any pack that uses them; use `--content` instead to remove **all** songs and packs. All settings are kept, a timestamped copy of the database is written to `backups\` first, and unreferenced media files are swept afterwards.

Close the app before running it. Afterwards, confirm the dashboard Overview reports **READY**.
