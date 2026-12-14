import { afterEach, describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import yazl from 'yazl';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { makeEnv, playSession, seededEnv, type TestEnv } from '../helpers/services';
import { openDatabase, currentSchemaVersion } from '../../src/main/db/database';
import { LATEST_SCHEMA_VERSION } from '../../src/main/db/migrations';
import { isSafeEntryName } from '../../src/main/services/archive';

const envs: TestEnv[] = [];
afterEach(() => { while (envs.length) envs.pop()!.cleanup(); });
const track = (e: TestEnv) => (envs.push(e), e);

const handle = (e: TestEnv) => ({ close: () => e.s.closeDb(), reopen: () => { e.s.openDb(); return e.s.ctx.db; } });

describe('migrations', () => {
  it('migrates a new database to the latest schema and is idempotent', () => {
    const e = track(makeEnv());
    expect(currentSchemaVersion(e.s.ctx.db)).toBe(LATEST_SCHEMA_VERSION);
    const again = openDatabase(e.s.ctx.paths.dbFile);
    expect(currentSchemaVersion(again)).toBe(LATEST_SCHEMA_VERSION);
    again.close();
  });

  it('refuses to open a database from a newer app version', () => {
    const e = track(makeEnv());
    e.s.ctx.db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (999, ?, ?)').run('future', 'x');
    e.s.closeDb();
    expect(() => openDatabase(e.s.ctx.paths.dbFile)).toThrow(/newer than this app/);
  });

  it('rolls back a failing transaction without partial writes', async () => {
    const e = track(await seededEnv());
    const before = (e.s.ctx.db.prepare('SELECT COUNT(*) AS n FROM songs').get() as { n: number }).n;
    expect(() => e.s.ctx.db.transaction(() => {
      e.s.ctx.db.prepare("INSERT INTO songs (id, internal_title, created_at) VALUES ('x', 'y', 'z')").run();
      throw new Error('boom');
    })()).toThrow('boom');
    expect((e.s.ctx.db.prepare('SELECT COUNT(*) AS n FROM songs').get() as { n: number }).n).toBe(before);
  });
});

describe('full backup and restore', () => {
  it('backs up with a consistent snapshot and restores sessions, content and media', async () => {
    const e = track(await seededEnv());
    playSession(e.s, 'Before Backup', 'ccccc');
    const file = join(e.root, 'test.cthbackup');
    await e.s.backup.createBackup(file);
    expect(existsSync(file)).toBe(true);
    expect(e.s.settings.lastBackupAt()).toBeTruthy();

    // Change state after the backup.
    playSession(e.s, 'After Backup', 'wwwww');
    expect(e.s.sessions.list({}).length).toBe(2);

    const { safetyBackup } = await e.s.backup.restoreBackup(file, handle(e));
    expect(existsSync(safetyBackup)).toBe(true);
    const names = e.s.sessions.list({}).map((x) => x.nickname);
    expect(names).toEqual(['Before Backup']);
    expect(e.s.content.readiness().ready).toBe(true);
    expect(readdirSync(e.s.ctx.paths.audioDir)).toHaveLength(6);
    // the app keeps working after restore
    playSession(e.s, 'Post Restore', 'ccccc');
    const audits = e.s.ctx.db.prepare("SELECT action FROM audit_events WHERE action = 'backup.restore'").all();
    expect(audits).toHaveLength(1);
  });

  it('rejects a tampered backup and preserves the working state', async () => {
    const e = track(await seededEnv());
    playSession(e.s, 'Keep Me', 'ccccc');
    const file = join(e.root, 'bad.cthbackup');
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from(JSON.stringify({ format: 'complete-the-hit-backup', formatVersion: 1, appVersion: 'x', schemaVersion: 1, createdAt: 'x', files: [{ path: 'database.sqlite', sha256: 'a'.repeat(64), size: 5 }] })), 'manifest.json');
    zip.addBuffer(Buffer.from('hello'), 'database.sqlite');
    zip.end();
    await pipeline(zip.outputStream, createWriteStream(file));
    await expect(e.s.backup.restoreBackup(file, handle(e))).rejects.toThrow(/Checksum/);
    expect(e.s.sessions.list({}).map((x) => x.nickname)).toEqual(['Keep Me']);
  });

  it('rejects path traversal in archives', async () => {
    expect(isSafeEntryName('../evil.txt')).toBe(false);
    expect(isSafeEntryName('media/../../evil')).toBe(false);
    expect(isSafeEntryName('C:/Windows/x')).toBe(false);
    expect(isSafeEntryName('/etc/passwd')).toBe(false);
    expect(isSafeEntryName('media\\audio\\x.wav')).toBe(false);
    expect(isSafeEntryName('media/audio/x.wav')).toBe(true);
    const e = track(makeEnv());
    const file = join(e.root, 'slip.cthbackup');
    const zip = new yazl.ZipFile();
    zip.addBuffer(Buffer.from('{}'), 'manifest.json');
    zip.addBuffer(Buffer.from('x'), 'media/audio/../../../escape.txt'.replace('../../../', 'zz/'));
    zip.end();
    await pipeline(zip.outputStream, createWriteStream(file));
    await expect(e.s.backup.restoreBackup(file, handle(e))).rejects.toThrow(/Unexpected file/);
  });

  it('rejects a non-archive file', async () => {
    const e = track(makeEnv());
    const file = join(e.root, 'x.cthbackup');
    writeFileSync(file, 'not a zip');
    await expect(e.s.backup.restoreBackup(file, handle(e))).rejects.toThrow(/not a valid archive/);
  });

  it('snapshot taken by backup passes integrity check', async () => {
    const e = track(await seededEnv());
    const file = join(e.root, 'ok.cthbackup');
    await e.s.backup.createBackup(file);
    const { dir } = await e.s.backup.inspectBackup(file);
    const db = new Database(join(dir, 'database.sqlite'), { readonly: true });
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    db.close();
  });
});

describe('content packages', () => {
  it('exports a published pack and imports it into a fresh booth as new songs + draft pack', async () => {
    const src = track(await seededEnv());
    const active = src.s.settings.livePackVersionIds()[0]!;
    const file = join(src.root, 'pack.cthpack');
    await src.s.backup.exportContent(active, file);

    const dst = track(makeEnv());
    const result = await dst.s.backup.importContent(file);
    expect(result.songs).toBe(5);
    expect(result.packName).toBe('Test Pack');
    const packs = dst.s.content.listPacks();
    expect(packs).toHaveLength(1);
    const pv = packs[0]!.versions[0]!;
    expect(pv.status).toBe('draft');
    const published = dst.s.content.publishPack(pv.id);
    dst.s.content.activatePack(published.id);
    expect(dst.s.content.readiness().ready).toBe(true);

    // Importing again into the same booth: media deduplicated, pack name collision handled.
    const again = await dst.s.backup.importContent(file);
    expect(again.reusedMedia).toBe(5);
    expect(again.packName).toBe('Test Pack (imported)');
  });

  it('imports nothing when content is invalid', async () => {
    const e = track(makeEnv());
    const file = join(e.root, 'bad.cthpack');
    const zip = new yazl.ZipFile();
    const body = Buffer.from(JSON.stringify({ pack: null, questions: [{ key: 'q0', audioKey: 'm0', draft: {} }], media: [] }));
    const crypto = await import('node:crypto');
    zip.addBuffer(Buffer.from(JSON.stringify({ format: 'complete-the-hit-content', formatVersion: 1, appVersion: 'x', createdAt: 'x', files: [{ path: 'content.json', sha256: crypto.createHash('sha256').update(body).digest('hex'), size: body.length }] })), 'manifest.json');
    zip.addBuffer(body, 'content.json');
    zip.end();
    await pipeline(zip.outputStream, createWriteStream(file));
    await expect(e.s.backup.importContent(file)).rejects.toThrow(/invalid/);
    expect(e.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' })).toHaveLength(0);
    expect(readdirSync(e.s.ctx.paths.audioDir)).toHaveLength(0);
  });
});
