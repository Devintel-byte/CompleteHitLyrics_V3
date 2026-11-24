# Architecture

## Summary

Complete the Hit is an Electron application with a strict split between an unprivileged UI and a privileged main process.

```
┌──────────────── Renderer (sandboxed, no Node) ────────────────┐
│ Player UI (React)            Admin UI (React + Tailwind)       │
│   └─ XState game machine       └─ forms, timeline editor        │
│   └─ Web Audio engine                                           │
└──────────── window.cth / window.cthAdmin (preload) ────────────┘
                 │ allow-listed IPC channels only
┌──────────────── Main process (privileged) ─────────────────────┐
│ Controller: sender guard → zod validation → admin auth check    │
│ Services: Session · Content · Settings · Auth · Media ·         │
│           Competition/Leaderboard · Backup/Import/Export · Log  │
│ SQLite (better-sqlite3, WAL) · managed media folder · logs      │
│ cth-media:// protocol (asset id → managed file, nothing else)   │
└─────────────────────────────────────────────────────────────────┘
```

- **Business rules are pure and shared** (`src/shared`): scoring, ranking, validation, settings schema. They have no React, Electron or database dependency and are unit tested directly.
- **Gameplay is an explicit finite state machine** (`src/renderer/src/game/machine.ts`, XState v5). React only renders the current state and forwards input. Every timer, audio node and callback belongs to a state and is cancelled when the state exits.
- **The main process is authoritative.** The renderer submits `{sessionId, roundIndex, selectedOptionId, elapsedMs}`. Main checks the option belongs to the round, that rounds are in order, scores with the session's frozen settings, persists in a transaction and returns the result, including the correct answer, which the renderer never sees beforehand.

## Gameplay state machine

```
BOOTING ─▶ ATTRACT ─PLAY─▶ NAME_ENTRY ─START(session created)─▶ INSTRUCTIONS ─LET'S GO─▶ SESSION_PREPARING
   │           ▲  ▲                                                                       │ (audio running + round 1 decoded)
   │           │  └──────────── idle / BACK (session abandoned) ◀─────────────────────────┤
   ▼           │                                                                          ▼
OPERATOR_REQUIRED (recovery / not ready / interruption / admin)               ┌─▶ ROUND_WARMUP (≥ warm-up AND audio loaded)
                                                                              │        ▼
                                                                              │   ROUND_COUNTDOWN 3·2·1 (focus loss → restart warm-up)
                                                                              │        ▼
                                                                              │   LISTENING listeningStart→cut (focus/audio loss → OPERATOR_REQUIRED)
                                                                              │        ▼
                                                                              │   ANSWERING.presenting → OPTIONS_SHOWN → ANSWERING.open (timer starts here)
                                                                              │        ▼ first ANSWER or deadline
                                                                              │   ANSWER_LOCKED (persist round; failure → RECOVERABLE_ERROR, retry is idempotent)
                                                                              │        ▼
                                                                              │   REVEAL cut→revealEnd (+ feedback hold, confetti if correct)
                                                                              │        ▼
                                                                              └── ROUND_SAVING (confirm saved; more rounds?)
                                                                                       ▼
                                                                         SESSION_COMPLETING ─▶ RESULTS ─▶ (LEADERBOARD) ─▶ ATTRACT
```

Round outcomes are `correct | incorrect | timeout | interrupted`, stored separately from session status `active | completed | abandoned | interrupted`.

Guarantees and where they are enforced:

| Requirement | Enforcement |
|---|---|
| Timer starts only when options are interactive | `ANSWERING.presenting` waits for `OPTIONS_SHOWN`, sent after two animation frames once the buttons are laid out; the `ANSWER_WINDOW` delay belongs to `ANSWERING.open` |
| Monotonic scoring clock | `performance.now()` timestamps on events; elapsed = answer.at − shownAt. Display countdown is derived from the deadline, never used for scoring |
| Only the first answer counts | `ANSWER` is handled only in `ANSWERING.open`, which is left on the first one. Keys ignore `repeat` |
| No late callbacks | Audio callbacks carry a round token checked by guard `isCurrentToken`; invoked actors are stopped on state exit |
| Never award points twice | DB `UNIQUE(session_id, round_index)`; submit returns the stored row if it exists; rounds are immutable by trigger |
| Loading never consumes answer time | Audio is decoded during warm-up (`prepareRound` waits for both the warm-up delay and the decode) |
| Losing focus is not an interruption | Minimising the booth, alt-tabbing or clicking the dashboard on another monitor leave the round running. Only a real loss stops play: the machine sleeping, the screen locking, or audio failing. Background throttling is off, so timers and audio keep running while hidden |
| Idle timers respect visibility | While the window is off screen, idle countdowns restart instead of firing. Nobody can walk away from a screen they cannot see, so a hidden booth never abandons the session in front of it |

## Data model (SQLite, migration v1)

| Table | Purpose |
|---|---|
| `app_settings` | Settings JSON (validated with zod on every read and write), live pack id, last backup time |
| `admin_credentials` | One row: scrypt salt + hash + parameters. Never plaintext |
| `auth_throttle` | Persistent failed-attempt counter and lockout |
| `media_assets` | Managed audio/images: checksum (dedupe), stored name, mime, size, duration |
| `songs` | Logical song (internal title, archived flag) |
| `question_versions` | Versioned question content: metadata, difficulty, audio, markers, correct option, approval & rights notes, status `draft/published/archived` |
| `answer_options` | Three options per version (position 0–2) |
| `packs`, `pack_versions`, `pack_rounds` | Versioned packs; rounds reference exact published question versions, warm-up text, intended difficulty, reveal behaviour |
| `competitions` | Frozen config hash (pack version, round count, answer time, points, bonus). At most one active (partial unique index) |
| `sessions` | Nickname, status, competition, pack version, **settings snapshot**, **plan** (ordered question versions, visible option order, correct ids), totals, exclusion, interruption info |
| `session_rounds` | Per-round selected option id, outcome, precise response ms, base points, speed bonus, round score |
| `audit_events` | Publication, settings changes, imports, restores, competition starts, destructive actions, auth events (no secrets) |

Integrity is enforced in the database, not only in code: foreign keys (`RESTRICT` for anything history depends on), unique constraints, a `CHECK` that published questions have valid markers, and triggers that make **published question versions, their answers, published pack versions and recorded rounds immutable**.

## Security model

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`, no webviews, devtools off in packaged builds.
- One sandboxed preload exposes only the API for its page (player or admin). Every channel is in an explicit allow-list (`src/shared/channels.ts`); main verifies the **sending window**, validates the payload with **zod**, and for admin channels requires an authenticated, non-expired operator session bound to that window.
- No arbitrary SQL, filesystem paths or IPC are exposed. File selection always happens through native dialogs opened by main. Media are served through `cth-media://asset/<id>`, which resolves ids to files inside managed storage only.
- Strict Content-Security-Policy; all non-local requests are cancelled in the session request filter (`file:` limited to the bundled renderer folder); permission requests are denied; navigation, redirects and new windows are blocked.
- Single-instance lock. Protected exit: in booth builds the window cannot be closed except via the dashboard.
- The dashboard has no password. Booth operations are reachable by anyone at the machine, so the only protection is OS-level kiosk lockdown (see DEPLOYMENT.md). IPC is still restricted to the live dashboard window, so the player page can never call admin channels.

## Key decisions (documented defaults)

| Decision | Choice and reason |
|---|---|
| Build tooling | electron-vite (Vite for main, preload, renderer) + electron-builder (NSIS) |
| SQLite driver | better-sqlite3 v13: synchronous, transactional, and ships Node-API prebuilds for win32-x64, so **no native rebuild** is needed for any Electron version |
| When a round is saved | At answer lock, before reveal (stricter than "save after reveal": an interruption during the reveal cannot lose the answer). `ROUND_SAVING` confirms persistence before advancing |
| Who knows the correct answer | Only main, until the answer is recorded |
| Answer order | Shuffled per session by default (crypto RNG); visible order stored per round. Configurable |
| Competitions | Rolled automatically whenever pack version, round count, answer time, points or bonus change, so incomparable sessions are never ranked together. Operators can also start one by name |
| Superseded sessions | If a new session starts while another is unfinished (e.g. renderer crash), the old one is preserved, marked interrupted and queued for an operator decision |
| Interrupted rounds | Recorded as `interrupted` (0 points, not wrong); never replayed; operator chooses "continue (unranked)" or "end" |
| Countdown focus loss | Nothing heard yet, so the round restarts at warm-up instead of interrupting |
| Audio formats | WAV, MP3, OGG (Vorbis/Opus), FLAC. AAC/M4A excluded because Electron's bundled FFmpeg is not guaranteed to decode it |
| Bundled content | None. The library starts empty; every song is supplied by the operator |
| Captions | Optional SubRip per question version, stored in the row so publishing freezes it. Split and clamped in the main process: the renderer is never sent any cue at or past the cut point, so the player window cannot leak the missing lyric |
| Windows | Player (booth), Operator (dashboard) and an optional read-only Leaderboard display, each on a chosen monitor. The leaderboard preload exposes two getters and a refresh signal and nothing else |
| Theming | One token set in `src/shared/theme.ts` drives all three windows. The operator picks eight colours; dim text, borders and readable button ink are derived, so a theme cannot produce unreadable text |
| Fonts/icons | Anton + Inter (SIL OFL) via @fontsource, lucide-react icons (ISC); bundled locally |
| Confetti | Own ~100-line canvas component (no dependency), replaceable via props |
