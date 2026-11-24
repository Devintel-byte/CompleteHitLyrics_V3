import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { MIGRATIONS, LATEST_SCHEMA_VERSION } from './migrations';

export type Db = Database.Database;

export interface OpenOptions {
  /** Called with the database before pending migrations are applied to a database that already has data. */
  beforeMigrate?: (db: Db, fromVersion: number, toVersion: number) => void;
}

export function openDatabase(file: string, options: OpenOptions = {}): Db {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = FULL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    migrate(db, options);
    const fk = db.pragma('foreign_key_check') as unknown[];
    if (fk.length > 0) throw new Error(`Database foreign key check failed (${fk.length} problems).`);
    return db;
  } catch (e) {
    // Hand back no handle at all rather than a half-opened one: a leaked handle keeps the file
    // locked, which blocks a restore, a backup or even deleting the data folder afterwards.
    try { db.close(); } catch { /* nothing useful to do while already failing */ }
    throw e;
  }
}

export function currentSchemaVersion(db: Db): number {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as { v: number | null };
  return row.v ?? 0;
}

export function migrate(db: Db, options: OpenOptions = {}): { from: number; to: number } {
  const from = currentSchemaVersion(db);
  if (from > LATEST_SCHEMA_VERSION) {
    throw new Error(`Database schema v${from} is newer than this app (v${LATEST_SCHEMA_VERSION}). Install a newer version or restore a compatible backup.`);
  }
  const pending = MIGRATIONS.filter((m) => m.version > from);
  if (pending.length === 0) return { from, to: from };
  if (from > 0) options.beforeMigrate?.(db, from, LATEST_SCHEMA_VERSION);
  for (const m of pending) {
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString());
    })();
  }
  return { from, to: LATEST_SCHEMA_VERSION };
}

/** Consistent online snapshot using SQLite's backup API (safe while the DB is in use). */
export async function snapshotDatabase(db: Db, destination: string): Promise<void> {
  mkdirSync(dirname(destination), { recursive: true });
  if (existsSync(destination)) throw new Error('Snapshot destination already exists.');
  await db.backup(destination);
}
