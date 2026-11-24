# Backup and restore

## What a full backup contains

A `.cthbackup` file is a ZIP with:

- `manifest.json`: format version, app version, database schema version, SHA-256 and size of every file
- `database.sqlite`: a consistent snapshot made with SQLite's online backup API (safe while the app is running), integrity-checked before packaging
- `media/audio/*`, `media/images/*`: all managed media

Content, settings, sessions, leaderboards, competitions and the audit log are all in the database.

## Create a backup

Dashboard → **Backup & maintenance → Create backup…** → choose a location (preferably a USB drive). The file is written, re-opened and fully verified (checksums, database integrity) **before** “Backup saved and verified” is shown. Overview shows the last backup time.

Recommended: before and after every event, before updates, and before large content changes. Keep at least two copies on different drives.

## Restore

1. Make sure no player is mid-game (restore is refused while a session is running).
2. Dashboard → **Backup & maintenance → Restore backup…**, type `RESTORE` to confirm, choose the file.
3. The app then:
   1. extracts the backup to a staging folder with path, symlink, size and type checks;
   2. verifies every checksum and the database's integrity and references, and upgrades a copy if it comes from an older app version;
   3. writes an automatic **safety backup** of the current data to `%APPDATA%\Complete the Hit\backups\auto-before-restore-….cthbackup`;
   4. swaps the data and media folders; if anything fails, the previous folders are put back and you see “Restore failed. The previous data was kept.”
4. The player screen reloads with the restored data.

Backups from a **newer** app version are refused. Install that version first.

## Automatic safety copies

`%APPDATA%\Complete the Hit\backups\` also receives `auto-before-migration-…sqlite` whenever an update changes the database schema. These are not cleaned up automatically; delete old ones when disk space matters.

## Manual recovery without the app

If the app cannot start (see TROUBLESHOOTING.md):

1. Close the app. Copy `%APPDATA%\Complete the Hit` somewhere safe.
2. To roll back a migration: replace `data\complete-the-hit.sqlite` with the `auto-before-migration-…sqlite` copy (rename it), delete any `complete-the-hit.sqlite-wal`/`-shm` files next to it, and install the previous app version.
3. A `.cthbackup` is a normal ZIP: its `database.sqlite` and `media\` folders map directly onto `data\complete-the-hit.sqlite` and `media\`.

## Content packages vs backups

| | Full backup `.cthbackup` | Content package `.cthpack` |
|---|---|---|
| Purpose | Disaster recovery / clone a booth | Share songs and a pack with another booth |
| Contains | Everything, including sessions and settings | One published pack, its song versions and audio |
| Effect | Replaces all data (after a safety backup) | Adds new songs and a draft pack; never deletes anything |
