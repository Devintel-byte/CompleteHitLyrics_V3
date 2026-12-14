# Complete the Hit

A fully offline touchscreen music-quiz booth for Windows. A player hears a song excerpt, the music stops at a missing lyric, three answers appear, and they have a few seconds to pick the right one. Five rounds of rising difficulty, a speed bonus, confetti, optional on-screen lyric captions and a local leaderboard that can run fullscreen on its own monitor. Operators manage songs, timing markers, answers, packs, settings, branding, sessions, competitions and backups from a built-in dashboard. No internet is needed at runtime.

> **Status:** feature-complete for production review. See [Verification status](#verification-status) for exactly what has and has not been verified.

## Quick start (developer machine)

Requirements: Node.js 22.12+ and npm. Internet is needed only for `npm ci`.

```bash
npm ci                 # installs dependencies
npm run dev            # runs the app with hot reload (windowed, devtools enabled)
```

The app ships with **no content**. On first launch the library is empty and the booth reports NOT READY until you add songs and activate a pack. `npm run dev` opens the game window **and** the operator dashboard together. From the game window, **Ctrl+Shift+A** (or 5 taps in the top-left corner) opens the dashboard at any time. Set `CTH_OPEN_ADMIN=0` to start with the game window alone. See [docs/ADMIN_CONTENT_GUIDE.md](docs/ADMIN_CONTENT_GUIDE.md) for adding your first songs and pack.

## Commands

| Purpose | Command |
|---|---|
| Development (hot reload) | `npm run dev` |
| Type checking (strict) | `npm run typecheck` |
| Linting | `npm run lint` |
| Unit tests (scoring, state machine, validation, ranking…) | `npm run test:unit` |
| Integration tests (real SQLite, backup/restore, import) | `npm run test:integration` |
| End-to-end tests (real Electron app; Linux needs `xvfb-run -a`) | `npm run test:e2e` |
| Everything | `npm run check` |
| Production build | `npm run build` |
| Windows installer (run **on Windows**) | `npm run package:win` → `release/<version>/Complete-the-Hit-Setup-<version>.exe` |
| Unpacked package for the current OS | `npm run package:dir` |

## Documentation

| Guide | For |
|---|---|
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Supported systems, installation, kiosk lockdown, auto-launch, updates, signing, deployment checklist |
| [docs/OPERATOR_GUIDE.md](docs/OPERATOR_GUIDE.md) | Running the booth day to day, operator screens, displays, captions, theming |
| [docs/ADMIN_CONTENT_GUIDE.md](docs/ADMIN_CONTENT_GUIDE.md) | Adding songs, setting timing markers, answers, packs, publishing |
| [docs/BACKUP_RESTORE.md](docs/BACKUP_RESTORE.md) | Backups, restores, content packages |
| [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) | Problems and fixes |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Architecture, data model, state machine, security, design decisions |
| [docs/DESIGN.md](docs/DESIGN.md) | The design system: palette, type, structure, and what it avoids |
| [docs/TESTING.md](docs/TESTING.md) | Test suites, coverage map, hardware & offline verification procedure |
| [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) | What is out of scope or unverified |

## Repository structure

```
src/
  shared/            Pure, framework-free business rules used by main and renderer
    scoring.ts         Pure scoring function (speed bonus, deadline boundaries)
    ranking.ts         Leaderboard ranking with shared ranks
    content.ts         Question/pack validation, publish rules
    settings.ts        Settings schema (zod), defaults, bounds
    nickname.ts text.ts timing.ts
    ipc.ts channels.ts IPC contract: allow-listed channels, DTOs, zod payload schemas
  main/              Electron main process (all privileged work)
    index.ts           App bootstrap, single instance, CSP, media protocol, request filter
    controller.ts      Windows, guards, IPC handlers (validated, authenticated)
    windows.ts         Locked-down BrowserWindows
    ipc/wrap.ts        IPC registration + error mapping
    db/                SQLite (better-sqlite3), versioned migrations, immutability triggers
    services/          session, scoring use, content, settings, auth, media, competition,
                       backup/import/export, archive (safe zip), logger
  preload/index.ts   Sandboxed preload: exposes only the API for the current page
  renderer/
    player.html admin.html
    src/game/          XState gameplay machine + Web Audio engine (no React)
    src/player/        Player touchscreen UI
    src/leaderboard/   Read-only fullscreen leaderboard display
    src/admin/         Operator dashboard (Songs, Timeline editor, Packs, Settings, …)
    src/ui/            Confetti (canvas)
    src/styles/        Shared theme tokens + styles (Tailwind for admin)
scripts/reset-for-production.mjs  Clears demo content and leaderboard history from a booth's data folder
tests/ unit/ integration/ e2e/ helpers/
build/icon.png       App icon (generated, original)
electron-builder.yml Packaging (NSIS installer for Windows x64)
```

## Verification status

Verified in this repository's Linux CI-style environment (Electron 45, Xvfb virtual display):

- Type checking (strict), linting: **pass**
- 50 unit tests + 38 integration tests: **pass**
- 16 end-to-end tests against the real Electron app, including full 5-song sessions, all-correct / all-wrong / all-timeout / mixed, rapid taps, keyboard answers, kill-and-recover, missing audio, dashboard access, publishing, settings-for-new-sessions-only, confetti on/off, idle reset, layout at 1024×600 / 1280×720 / 1920×1080, and a **packaged** (asar) Linux build: **pass**

**Not verified** (requires the booth hardware / Windows; procedures in [docs/TESTING.md](docs/TESTING.md)):

- The Windows NSIS installer was **not built here** (electron-builder needs Windows, or Wine on Linux, to produce it). Build it on Windows with `npm run package:win`.
- No test has run on Windows, a touchscreen, real speakers, sleep/wake, audio-device changes, or extended (multi-hour) operation.
- The installer is **unsigned** unless you configure a code-signing certificate ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#code-signing)).
- macOS and Linux are **not supported** for production; the code is portable but no production package has been tested there.

## Look and feel

The interface has a documented design system — palette, typefaces, structure and the things it
deliberately avoids. See [docs/DESIGN.md](docs/DESIGN.md) before changing how anything looks.
Interactive primitives come from [Radix UI](https://www.radix-ui.com/) and are skinned with the
project's own tokens; nothing uses stock component styling.

## Displays, captions and theming

- **Displays** — assign the game window to any detected monitor, run it full screen or in **kiosk
  mode**, and optionally put a dedicated leaderboard on a second monitor for the audience. The board
  refreshes as soon as a player finishes and never takes focus from the booth.
- **Minimising is safe** — losing window focus, alt-tabbing or minimising never interrupts a round or
  abandons a session. Only a real loss stops play: the machine sleeping, the screen locking, or audio
  failing. Idle timers pause while the window is off screen.
- **Packs** — export a published pack as a `.cthpack`, and import one either as a new pack or
  **merged into a pack you already have**. A merge lands as a new draft, so the live pack keeps
  running until you publish.
- **Captions** — a song can carry a `.srt` file; the lyric shows along the bottom while the music
  plays. Cues are clamped at the cut point **in the main process**, so the player window is never sent
  the missing lyric. The missing line can optionally appear on the reveal screen.
- **Theme & look** — seven presets (Fuze Festival is the default) plus per-colour control, text size, weight and corner roundness,
  applied to the booth, the leaderboard display and the dashboard. Only eight colours are editable;
  dim text, borders and readable button ink are derived so a theme cannot be unreadable.

## Content and rights

No audio, lyrics or answer text ships with this application. Every song is added by the operator. Importing audio into the app does **not** grant permission to use it; record the rights review in each song's notes before public events.

Tests do not depend on bundled content either: they synthesise their own tones at run time (`tests/helpers/fixture-audio.ts`).
