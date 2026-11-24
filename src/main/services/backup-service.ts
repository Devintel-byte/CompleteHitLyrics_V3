import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, copyFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { z } from 'zod';
import Database from 'better-sqlite3';
import { LATEST_SCHEMA_VERSION } from '../db/migrations';
import { currentSchemaVersion, migrate, snapshotDatabase, type Db } from '../db/database';
import { validateQuestionForPublish, hasErrors, QuestionDraftSchema, PackRoundDraftSchema, type QuestionDraft } from '@shared/content';
import { AppError, audit, newId, type Ctx } from './core';
import { extractZipSafely, writeZip, type ZipInput } from './archive';
import { probeAudioDurationMs, sha256File, sniff, AUDIO_MAX_BYTES, type MediaService } from './media-service';
import type { ContentService } from './content-service';

export const BACKUP_FORMAT_VERSION = 1;
export const CONTENT_FORMAT_VERSION = 1;
const MAX_ARCHIVE_BYTES = 4 * 1024 * 1024 * 1024;

const ManifestFile = z.object({ path: z.string().max(240), sha256: z.string().regex(/^[0-9a-f]{64}$/), size: z.number().int().min(0) });
const BackupManifest = z.object({
  format: z.literal('complete-the-hit-backup'),
  formatVersion: z.number().int(),
  appVersion: z.string().max(40),
  schemaVersion: z.number().int().min(1),
  createdAt: z.string().max(40),
  files: z.array(ManifestFile).max(20000),
});
const ContentManifest = z.object({
  format: z.literal('complete-the-hit-content'),
  formatVersion: z.number().int(),
  appVersion: z.string().max(40),
  createdAt: z.string().max(40),
  files: z.array(ManifestFile).max(5000),
});
/**
 * The draft as it travels inside a package. Captions were added after the format shipped, so they
 * carry defaults here: a `.cthpack` exported by an earlier build has no caption fields at all, and
 * must still import rather than being rejected as "from an incompatible version".
 */
const PackagedDraft = QuestionDraftSchema.omit({ audioAssetId: true }).extend({
  captionsSrt: QuestionDraftSchema.shape.captionsSrt.default(null),
  captionsOffsetMs: QuestionDraftSchema.shape.captionsOffsetMs.default(0),
  captionsName: QuestionDraftSchema.shape.captionsName.default(null),
});

const ContentBody = z.object({
  pack: z.object({ name: z.string().trim().min(1).max(80), rounds: z.array(PackRoundDraftSchema.omit({ questionVersionId: true }).extend({ questionKey: z.string().max(80) })).min(1).max(10) }).nullable(),
  questions: z.array(z.object({ key: z.string().max(80), audioKey: z.string().max(80), draft: PackagedDraft })).max(1000),
  media: z.array(z.object({ key: z.string().max(80), file: z.string().max(240), sha256: z.string().regex(/^[0-9a-f]{64}$/), originalName: z.string().max(200) })).max(1000),
});

interface MediaFact { abs: string; sha: string; ext: string; mime: string; size: number; durationMs: number; originalName: string }

export interface ImportReport {
  /** Songs genuinely added to the library. */
  songs: number;
  packName: string | null;
  /** Audio files already in managed storage that were reused instead of copied again. */
  reusedMedia: number;
  /** Songs already in the library that were reused instead of duplicated (merge only). */
  reusedSongs: number;
  /** The pack the rounds were merged into, or null for a normal import. */
  mergedInto: string | null;
  /** Rounds the resulting pack draft has. */
  roundCount: number;
}

/** The most rounds a pack version may hold; the database and the editor agree on this. */
const MAX_PACK_ROUNDS = 10;

function stamp(iso: string): string { return iso.replace(/[:.]/g, '-'); }

function verifyManifestFiles(dir: string, files: z.infer<typeof ManifestFile>[], extracted: string[]): void {
  const listed = new Set(files.map((f) => f.path));
  for (const name of extracted) if (name !== 'manifest.json' && !listed.has(name)) throw new AppError('ARCHIVE_INVALID', `File not listed in manifest: ${name}`);
  for (const f of files) {
    const p = join(dir, f.path);
    if (!existsSync(p)) throw new AppError('ARCHIVE_MISSING_FILE', `Missing file in archive: ${f.path}`);
    if (statSync(p).size !== f.size || sha256File(p) !== f.sha256) throw new AppError('ARCHIVE_CHECKSUM', `Checksum mismatch: ${f.path}`);
  }
}

function manifestEntry(abs: string, zipPath: string) { return { path: zipPath, sha256: sha256File(abs), size: statSync(abs).size }; }

export interface DbHandle {
  close(): void;
  reopen(): Db;
}

export class BackupService {
  constructor(private readonly ctx: Ctx, private readonly media: MediaService, private readonly content: ContentService, private readonly appVersion: string) {}

  // ------------------------------------------------------------------ full backup
  async createBackup(outFile: string, actor = 'operator'): Promise<string> {
    const work = join(this.ctx.paths.stagingDir, `backup-${newId()}`);
    mkdirSync(work, { recursive: true });
    try {
      const dbCopy = join(work, 'database.sqlite');
      await snapshotDatabase(this.ctx.db, dbCopy);
      const check = new Database(dbCopy, { readonly: true });
      const ok = check.pragma('integrity_check', { simple: true });
      check.close();
      if (ok !== 'ok') throw new AppError('BACKUP_INTEGRITY', 'Database snapshot failed its integrity check.');
      const files: { abs: string; zipPath: string }[] = [{ abs: dbCopy, zipPath: 'database.sqlite' }];
      for (const [kind, dir] of [['audio', this.ctx.paths.audioDir], ['images', this.ctx.paths.imageDir]] as const) {
        for (const f of readdirSync(dir)) if (!f.endsWith('.importing')) files.push({ abs: join(dir, f), zipPath: `media/${kind}/${f}` });
      }
      const manifest = {
        format: 'complete-the-hit-backup', formatVersion: BACKUP_FORMAT_VERSION, appVersion: this.appVersion, schemaVersion: currentSchemaVersion(this.ctx.db),
        createdAt: this.ctx.clock.nowIso(), files: files.map((f) => manifestEntry(f.abs, f.zipPath)),
      };
      const entries: ZipInput[] = [{ zipPath: 'manifest.json', buffer: Buffer.from(JSON.stringify(manifest, null, 2)) }, ...files.map((f) => ({ absPath: f.abs, zipPath: f.zipPath }))];
      const tmpOut = `${outFile}.partial`;
      await writeZip(entries, tmpOut);
      renameSync(tmpOut, outFile);
      // Verify what was written before reporting success.
      await this.inspectBackup(outFile);
      this.ctx.db.prepare("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('last_backup_at', ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at")
        .run(JSON.stringify(manifest.createdAt), manifest.createdAt);
      audit(this.ctx, 'backup.create', { type: 'backup' }, { file: basename(outFile), files: files.length }, actor);
      return outFile;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /** Validates a backup end-to-end in a staging folder. Returns the staging dir (caller removes it). */
  async inspectBackup(file: string): Promise<{ dir: string; manifest: z.infer<typeof BackupManifest> }> {
    const dir = join(this.ctx.paths.stagingDir, `inspect-${newId()}`);
    try {
      const extracted = await extractZipSafely(file, dir, {
        maxEntries: 20001, maxTotalBytes: MAX_ARCHIVE_BYTES, maxFileBytes: Math.max(AUDIO_MAX_BYTES, 2 * 1024 * 1024 * 1024),
        allow: (n) => n === 'manifest.json' || n === 'database.sqlite' || /^media\/(audio|images)\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/.test(n),
      });
      if (!extracted.includes('manifest.json')) throw new AppError('ARCHIVE_INVALID', 'This is not a Complete the Hit backup (no manifest).');
      const manifest = BackupManifest.parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')));
      if (manifest.formatVersion > BACKUP_FORMAT_VERSION) throw new AppError('BACKUP_VERSION', 'This backup was made by a newer version of the app.');
      if (manifest.schemaVersion > LATEST_SCHEMA_VERSION) throw new AppError('BACKUP_VERSION', `Backup database schema v${manifest.schemaVersion} is newer than this app supports (v${LATEST_SCHEMA_VERSION}).`);
      verifyManifestFiles(dir, manifest.files, extracted);
      const dbPath = join(dir, 'database.sqlite');
      if (!existsSync(dbPath) || readFileSync(dbPath).subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') throw new AppError('ARCHIVE_INVALID', 'Backup database is missing or invalid.');
      for (const f of manifest.files.filter((x) => x.path.startsWith('media/'))) {
        const kind = sniff(readFileSync(join(dir, f.path)).subarray(0, 64));
        if (!kind) throw new AppError('ARCHIVE_INVALID', `Unrecognised media file: ${f.path}`);
      }
      return { dir, manifest };
    } catch (e) {
      rmSync(dir, { recursive: true, force: true });
      if (e instanceof z.ZodError) throw new AppError('ARCHIVE_INVALID', 'Backup manifest is invalid.');
      throw e;
    }
  }

  /**
   * Restore: validate fully in staging, take a safety backup, then swap data folders. Any failure after the swap
   * begins rolls back to the previous files, so the working state is preserved.
   */
  async restoreBackup(file: string, handle: DbHandle): Promise<{ safetyBackup: string }> {
    const { dir } = await this.inspectBackup(file);
    try {
      // Upgrade and check the staged copy before touching live data.
      const staged = new Database(join(dir, 'database.sqlite'));
      try {
        staged.pragma('foreign_keys = ON');
        migrate(staged);
        if (staged.pragma('integrity_check', { simple: true }) !== 'ok') throw new AppError('BACKUP_INTEGRITY', 'Backup database failed its integrity check.');
        const fk = staged.pragma('foreign_key_check') as unknown[];
        if (fk.length) throw new AppError('BACKUP_INTEGRITY', 'Backup database has broken references.');
        staged.pragma('wal_checkpoint(TRUNCATE)');
        staged.pragma('journal_mode = DELETE');
      } finally {
        staged.close();
      }
      const safety = join(this.ctx.paths.backupsDir, `auto-before-restore-${stamp(this.ctx.clock.nowIso())}.cthbackup`);
      await this.createBackup(safety, 'system');

      const t = stamp(this.ctx.clock.nowIso());
      const dataDir = dirname(this.ctx.paths.dbFile);
      const asideData = `${dataDir}.pre-restore-${t}`;
      const asideMedia = `${this.ctx.paths.mediaDir}.pre-restore-${t}`;
      handle.close();
      let movedData = false, movedMedia = false;
      try {
        renameSync(dataDir, asideData); movedData = true;
        renameSync(this.ctx.paths.mediaDir, asideMedia); movedMedia = true;
        mkdirSync(dataDir, { recursive: true });
        mkdirSync(this.ctx.paths.audioDir, { recursive: true });
        mkdirSync(this.ctx.paths.imageDir, { recursive: true });
        copyFileSync(join(dir, 'database.sqlite'), this.ctx.paths.dbFile);
        for (const [kind, target] of [['audio', this.ctx.paths.audioDir], ['images', this.ctx.paths.imageDir]] as const) {
          const src = join(dir, 'media', kind);
          if (existsSync(src)) for (const f of readdirSync(src)) copyFileSync(join(src, f), join(target, f));
        }
        this.ctx.db = handle.reopen();
      } catch (e) {
        this.ctx.log.error('restore.failed_rolling_back', { error: e });
        rmSync(dataDir, { recursive: true, force: true });
        rmSync(this.ctx.paths.mediaDir, { recursive: true, force: true });
        if (movedData) renameSync(asideData, dataDir);
        if (movedMedia) renameSync(asideMedia, this.ctx.paths.mediaDir);
        this.ctx.db = handle.reopen();
        throw new AppError('RESTORE_FAILED', 'Restore failed. The previous data was kept.');
      }
      rmSync(asideData, { recursive: true, force: true });
      rmSync(asideMedia, { recursive: true, force: true });
      audit(this.ctx, 'backup.restore', { type: 'backup' }, { file: basename(file), safetyBackup: basename(safety) });
      return { safetyBackup: safety };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /** Automatic backup before a schema migration. Plain file copy is safe here: the DB is not yet in use. */
  static preMigrationCopy(db: Db, backupsDir: string, from: number, to: number): string {
    db.pragma('wal_checkpoint(TRUNCATE)');
    const name = db.name;
    const dest = join(backupsDir, `auto-before-migration-v${from}-to-v${to}-${stamp(new Date().toISOString())}.sqlite`);
    mkdirSync(backupsDir, { recursive: true });
    copyFileSync(name, dest);
    return dest;
  }

  // ------------------------------------------------------------------ content packages
  async exportContent(packVersionId: string, outFile: string): Promise<string> {
    const pack = this.content.getPack((this.ctx.db.prepare('SELECT pack_id FROM pack_versions WHERE id = ?').get(packVersionId) as { pack_id: string } | undefined)?.pack_id ?? '');
    const pv = pack.versions.find((v) => v.id === packVersionId);
    if (!pv || pv.status === 'draft') throw new AppError('INVALID_STATE', 'Export a published pack version.');
    const questions: z.infer<typeof ContentBody>['questions'] = [];
    const mediaMap = new Map<string, { key: string; file: string; sha256: string; originalName: string; abs: string }>();
    const rounds = pv.rounds.map((r, i) => {
      const qvRow = this.ctx.db.prepare('SELECT * FROM question_versions WHERE id = ?').get(r.questionVersionId) as Parameters<ContentService['rowToDraft']>[0];
      const draft = this.content.rowToDraft(qvRow);
      const asset = this.media.get(draft.audioAssetId!)!;
      if (!mediaMap.has(asset.id)) {
        const abs = this.media.filePath(asset);
        if (!existsSync(abs)) throw new AppError('MEDIA_MISSING', `Audio missing for "${draft.internalTitle}".`);
        mediaMap.set(asset.id, { key: `m${mediaMap.size}`, file: `media/${asset.sha256}${this.media.extOf(asset)}`, sha256: asset.sha256, originalName: asset.original_name, abs });
      }
      const key = `q${i}`;
      const { audioAssetId: _omit, ...rest } = draft;
      questions.push({ key, audioKey: mediaMap.get(asset.id)!.key, draft: rest });
      return { questionKey: key, warmupText: r.warmupText, difficulty: r.difficulty, revealMetadata: r.revealMetadata };
    });
    const body = { pack: { name: pack.name, rounds }, questions, media: [...mediaMap.values()].map(({ abs: _a, ...m }) => m) };
    const bodyBuf = Buffer.from(JSON.stringify(body, null, 2));
    const work = join(this.ctx.paths.stagingDir, `export-${newId()}`);
    mkdirSync(work, { recursive: true });
    try {
      const bodyPath = join(work, 'content.json');
      writeFileSync(bodyPath, bodyBuf);
      const files = [{ abs: bodyPath, zipPath: 'content.json' }, ...[...mediaMap.values()].map((m) => ({ abs: m.abs, zipPath: m.file }))];
      const manifest = { format: 'complete-the-hit-content', formatVersion: CONTENT_FORMAT_VERSION, appVersion: this.appVersion, createdAt: this.ctx.clock.nowIso(), files: files.map((f) => manifestEntry(f.abs, f.zipPath)) };
      await writeZip([{ zipPath: 'manifest.json', buffer: Buffer.from(JSON.stringify(manifest, null, 2)) }, ...files.map((f) => ({ absPath: f.abs, zipPath: f.zipPath }))], `${outFile}.partial`);
      renameSync(`${outFile}.partial`, outFile);
      audit(this.ctx, 'content.export', { type: 'pack_version', id: packVersionId }, { file: basename(outFile), questions: questions.length });
      return outFile;
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  /**
   * Imports a content package as NEW songs (published) and a NEW pack (draft, for review).
   * Media are deduplicated by checksum. Everything is validated in staging first; the database work
   * happens in one transaction and newly copied files are removed if it fails.
   */
  /**
   * Checks a merge is possible before any media is copied, and works out the resulting round count.
   * Refuses early and in plain terms rather than failing half-way through.
   */
  private mergeTarget(packId: string, body: z.infer<typeof ContentBody>): { latestVersionId: string; packName: string; totalRounds: number } {
    const pack = this.content.getPack(packId);
    const latest = pack.versions[0];
    if (!latest) throw new AppError('NOT_FOUND', 'That pack has no versions to merge into.');
    if (!body.pack) throw new AppError('VALIDATION', 'This package has no pack in it, so there is nothing to merge. Import it without merging to add its songs.');
    const existingRounds = latest.rounds.length;
    const totalRounds = existingRounds + body.pack.rounds.length;
    if (totalRounds > MAX_PACK_ROUNDS) {
      throw new AppError('VALIDATION', `Merging would make ${totalRounds} rounds, and a pack can hold ${MAX_PACK_ROUNDS}.`, [
        `"${pack.name}" has ${existingRounds} round(s).`,
        `The package adds ${body.pack.rounds.length}.`,
        'Remove rounds from the pack first, or import the package as a new pack instead.',
      ]);
    }
    return { latestVersionId: latest.id, packName: pack.name, totalRounds };
  }

  /** A published version of the same audio with the same title: the same song, already imported. */
  private findExistingVersion(audioAssetId: string, internalTitle: string): string | null {
    const row = this.ctx.db
      .prepare("SELECT id FROM question_versions WHERE audio_asset_id = ? AND internal_title = ? AND status = 'published' ORDER BY version DESC LIMIT 1")
      .get(audioAssetId, internalTitle) as { id: string } | undefined;
    return row?.id ?? null;
  }

  /**
   * Imports a content package.
   *
   * Default: the songs arrive as new published songs and the pack as a new draft, so nothing that
   * already exists is touched. With `mergeIntoPackId`, the package's rounds are appended to a **new
   * draft version** of that pack instead — published versions stay immutable — and songs already in
   * the library (same audio and same title) are reused rather than duplicated.
   */
  async importContent(file: string, opts: { mergeIntoPackId?: string | null } = {}): Promise<ImportReport> {
    const dir = join(this.ctx.paths.stagingDir, `import-${newId()}`);
    const newFiles: string[] = [];
    try {
      const extracted = await extractZipSafely(file, dir, {
        maxEntries: 1100, maxTotalBytes: MAX_ARCHIVE_BYTES, maxFileBytes: AUDIO_MAX_BYTES,
        allow: (n) => n === 'manifest.json' || n === 'content.json' || /^media\/[0-9a-f]{64}\.[a-z0-9]{2,5}$/.test(n),
      });
      if (!extracted.includes('manifest.json')) throw new AppError('ARCHIVE_INVALID', 'This is not a Complete the Hit content package.');
      let manifest: z.infer<typeof ContentManifest>, body: z.infer<typeof ContentBody>;
      try {
        manifest = ContentManifest.parse(JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')));
        body = ContentBody.parse(JSON.parse(readFileSync(join(dir, 'content.json'), 'utf8')));
      } catch {
        throw new AppError('ARCHIVE_INVALID', 'Package manifest or content is invalid or from an incompatible version.');
      }
      if (manifest.formatVersion > CONTENT_FORMAT_VERSION) throw new AppError('PACKAGE_VERSION', 'This package was made by a newer version of the app.');
      verifyManifestFiles(dir, manifest.files, extracted);

      // Validate media and every question before touching managed storage.
      const mediaFacts = new Map<string, MediaFact>();
      for (const m of body.media) {
        const abs = join(dir, m.file);
        if (!existsSync(abs)) throw new AppError('ARCHIVE_MISSING_FILE', `Missing media: ${m.originalName}`);
        const kind = sniff(readFileSync(abs).subarray(0, 64));
        if (!kind || kind.kind !== 'audio') throw new AppError('MEDIA_UNSUPPORTED', `Unsupported audio: ${m.originalName}`);
        if (sha256File(abs) !== m.sha256) throw new AppError('ARCHIVE_CHECKSUM', `Checksum mismatch: ${m.originalName}`);
        mediaFacts.set(m.key, { abs, sha: m.sha256, ext: kind.ext, mime: kind.mime, size: statSync(abs).size, durationMs: await probeAudioDurationMs(abs), originalName: m.originalName });
      }
      const problems: string[] = [];
      for (const q of body.questions) {
        const mf = mediaFacts.get(q.audioKey);
        if (!mf) { problems.push(`"${q.draft.internalTitle}": audio missing from package.`); continue; }
        const issues = validateQuestionForPublish({ ...q.draft, audioAssetId: '00000000-0000-4000-8000-000000000000' }, { exists: true, readable: true, durationMs: mf.durationMs });
        if (hasErrors(issues)) problems.push(`"${q.draft.internalTitle}": ${issues.filter((i) => i.severity === 'error').map((i) => i.message).join(' ')}`);
      }
      if (body.pack) for (const r of body.pack.rounds) if (!body.questions.some((q) => q.key === r.questionKey)) problems.push(`Pack round references unknown question ${r.questionKey}.`);
      if (problems.length) throw new AppError('VALIDATION', 'The package contains invalid content. Nothing was imported.', problems.slice(0, 20));

      // Stage media into managed storage (dedupe by hash), remembering new files for rollback.
      const assetIdByKey = new Map<string, string>();
      const pendingAssets: { id: string; stored: string; mf: MediaFact }[] = [];
      let reused = 0;
      for (const [key, mf] of mediaFacts) {
        const existing = this.ctx.db.prepare("SELECT * FROM media_assets WHERE kind = 'audio' AND sha256 = ?").get(mf.sha) as { id: string; stored_name: string; kind: 'audio' } | undefined;
        if (existing && existsSync(this.media.filePath(existing))) { assetIdByKey.set(key, existing.id); reused++; continue; }
        const id = existing?.id ?? newId();
        const stored = existing?.stored_name ?? `${id}${mf.ext}`;
        const target = join(this.ctx.paths.audioDir, stored);
        copyFileSync(mf.abs, target);
        newFiles.push(target);
        assetIdByKey.set(key, id);
        if (!existing) pendingAssets.push({ id, stored, mf });
      }

      // Merging needs a real target, and a round budget, before anything is written.
      const merge = opts.mergeIntoPackId ? this.mergeTarget(opts.mergeIntoPackId, body) : null;

      const now = this.ctx.clock.nowIso();
      let packName: string | null = null;
      let mergedInto: string | null = null;
      let reusedSongs = 0;
      this.ctx.db.transaction(() => {
        for (const a of pendingAssets) {
          this.ctx.db.prepare("INSERT INTO media_assets (id, kind, sha256, original_name, stored_name, mime, size_bytes, duration_ms, created_at) VALUES (?, 'audio', ?, ?, ?, ?, ?, ?, ?)")
            .run(a.id, a.mf.sha, a.mf.originalName, a.stored, a.mf.mime, a.mf.size, a.mf.durationMs, now);
        }
        const versionByKey = new Map<string, string>();
        for (const q of body.questions) {
          const audioAssetId = assetIdByKey.get(q.audioKey)!;
          // When merging, a song already in the library is reused so re-importing a pack does not
          // leave the operator with two of everything.
          const existing = merge ? this.findExistingVersion(audioAssetId, q.draft.internalTitle) : null;
          if (existing) {
            versionByKey.set(q.key, existing);
            reusedSongs++;
            continue;
          }
          const draft: QuestionDraft = { ...q.draft, audioAssetId };
          const created = this.content.createSong(draft, 'import');
          this.content.publish(created.id, 'import');
          versionByKey.set(q.key, created.id);
        }

        if (merge) {
          const draftVersion = this.content.newPackDraft(merge.latestVersionId);
          const incoming = (body.pack?.rounds ?? []).map((r) => ({
            questionVersionId: versionByKey.get(r.questionKey)!,
            warmupText: r.warmupText,
            difficulty: r.difficulty,
            revealMetadata: r.revealMetadata,
          }));
          const kept = draftVersion.rounds.map((r) => ({
            questionVersionId: r.questionVersionId,
            warmupText: r.warmupText,
            difficulty: r.difficulty,
            revealMetadata: r.revealMetadata,
          }));
          this.content.savePackDraft(draftVersion.id, [...kept, ...incoming]);
          mergedInto = merge.packName;
          packName = merge.packName;
        } else if (body.pack) {
          const names = new Set((this.ctx.db.prepare('SELECT name FROM packs').all() as { name: string }[]).map((p) => p.name));
          let name = body.pack.name;
          for (let n = 1; names.has(name); n++) name = `${body.pack.name} (imported${n > 1 ? ` ${n}` : ''})`.slice(0, 80);
          const pv = this.content.createPack(name);
          this.content.savePackDraft(pv.id, body.pack.rounds.map((r) => ({ questionVersionId: versionByKey.get(r.questionKey)!, warmupText: r.warmupText, difficulty: r.difficulty, revealMetadata: r.revealMetadata })));
          packName = name;
        }
        audit(this.ctx, 'content.import', { type: 'import' }, { file: basename(file), songs: body.questions.length, pack: packName, mergedInto });
      })();
      return { songs: body.questions.length - reusedSongs, packName, reusedMedia: reused, reusedSongs, mergedInto, roundCount: merge?.totalRounds ?? body.pack?.rounds.length ?? 0 };
    } catch (e) {
      for (const f of newFiles) try { unlinkSync(f); } catch { /* ignore */ }
      throw e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
