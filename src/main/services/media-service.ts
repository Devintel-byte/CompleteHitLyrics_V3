import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, existsSync, openSync, readSync, renameSync, statSync, unlinkSync, readFileSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { parseFile } from 'music-metadata';
import type { MediaAssetDto } from '@shared/ipc';
import { AppError, audit, newId, type Ctx } from './core';

export const AUDIO_MAX_BYTES = 150 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

export type MediaKind = 'audio' | 'image';
export interface SniffResult { format: string; mime: string; ext: string; kind: MediaKind }

/** File-type detection by content, never by extension alone. */
export function sniff(head: Buffer): SniffResult | null {
  const ascii = (start: number, len: number) => head.subarray(start, start + len).toString('latin1');
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return { format: 'wav', mime: 'audio/wav', ext: '.wav', kind: 'audio' };
  if (ascii(0, 4) === 'OggS') return { format: 'ogg', mime: 'audio/ogg', ext: '.ogg', kind: 'audio' };
  if (ascii(0, 4) === 'fLaC') return { format: 'flac', mime: 'audio/flac', ext: '.flac', kind: 'audio' };
  if (ascii(0, 3) === 'ID3' || (head[0] === 0xff && head[1] !== undefined && (head[1] & 0xe0) === 0xe0 && (head[1] & 0x06) !== 0)) {
    return { format: 'mp3', mime: 'audio/mpeg', ext: '.mp3', kind: 'audio' };
  }
  if (head[0] === 0x89 && ascii(1, 3) === 'PNG') return { format: 'png', mime: 'image/png', ext: '.png', kind: 'image' };
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { format: 'jpeg', mime: 'image/jpeg', ext: '.jpg', kind: 'image' };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return { format: 'webp', mime: 'image/webp', ext: '.webp', kind: 'image' };
  return null;
}

export const SUPPORTED_AUDIO = 'WAV (PCM), MP3, OGG (Vorbis/Opus), FLAC';
export const SUPPORTED_IMAGE = 'PNG, JPEG, WebP';

function readHead(file: string, bytes = 64): Buffer {
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n);
  } finally {
    closeSync(fd);
  }
}

export function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export async function probeAudioDurationMs(file: string): Promise<number> {
  const meta = await parseFile(file, { duration: true, skipCovers: true });
  const seconds = meta.format.duration;
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) throw new AppError('AUDIO_UNREADABLE', 'Could not read the audio duration. The file may be damaged or in an unsupported encoding.');
  return Math.floor(seconds * 1000);
}

interface AssetRow {
  id: string; kind: MediaKind; sha256: string; original_name: string; stored_name: string; mime: string; size_bytes: number; duration_ms: number | null; created_at: string;
}

export class MediaService {
  constructor(private readonly ctx: Ctx) {}

  dirFor(kind: MediaKind): string { return kind === 'audio' ? this.ctx.paths.audioDir : this.ctx.paths.imageDir; }
  filePath(row: Pick<AssetRow, 'kind' | 'stored_name'>): string { return join(this.dirFor(row.kind), row.stored_name); }
  static url(id: string): string { return `cth-media://asset/${id}`; }

  get(id: string): AssetRow | undefined {
    return this.ctx.db.prepare('SELECT * FROM media_assets WHERE id = ?').get(id) as AssetRow | undefined;
  }

  /** Resolves an asset id to a managed file path for the media protocol. Never accepts paths. */
  resolveForServing(id: string): { path: string; mime: string } | null {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const row = this.get(id);
    if (!row) return null;
    const path = this.filePath(row);
    return existsSync(path) ? { path, mime: row.mime } : null;
  }

  facts(id: string | null): { exists: boolean; readable: boolean; durationMs: number | null } | null {
    if (!id) return null;
    const row = this.get(id);
    if (!row) return { exists: false, readable: false, durationMs: null };
    const path = this.filePath(row);
    if (!existsSync(path)) return { exists: false, readable: false, durationMs: null };
    const size = statSync(path).size;
    return { exists: true, readable: size === row.size_bytes && (row.kind !== 'audio' || (row.duration_ms ?? 0) > 0), durationMs: row.duration_ms };
  }

  /** Copies an external file into managed storage after validation. Deduplicates by content hash. */
  async importFile(sourcePath: string, expected: MediaKind, actor = 'operator'): Promise<AssetRow> {
    if (!existsSync(sourcePath)) throw new AppError('MEDIA_NOT_FOUND', 'The selected file no longer exists.');
    const stat = statSync(sourcePath);
    if (!stat.isFile()) throw new AppError('MEDIA_INVALID', 'Select a file, not a folder.');
    const limit = expected === 'audio' ? AUDIO_MAX_BYTES : IMAGE_MAX_BYTES;
    if (stat.size === 0) throw new AppError('MEDIA_EMPTY', 'The file is empty.');
    if (stat.size > limit) throw new AppError('MEDIA_TOO_LARGE', `File is too large (max ${Math.round(limit / 1024 / 1024)} MB).`);
    const kind = sniff(readHead(sourcePath));
    if (!kind || kind.kind !== expected) {
      throw new AppError('MEDIA_UNSUPPORTED', `Unsupported or unrecognised file. Supported ${expected} formats: ${expected === 'audio' ? SUPPORTED_AUDIO : SUPPORTED_IMAGE}.`);
    }
    const sha = sha256File(sourcePath);
    const existing = this.ctx.db.prepare('SELECT * FROM media_assets WHERE kind = ? AND sha256 = ?').get(expected, sha) as AssetRow | undefined;
    if (existing && existsSync(this.filePath(existing))) return existing;

    const durationMs = expected === 'audio' ? await probeAudioDurationMs(sourcePath) : null;
    const id = existing?.id ?? newId();
    const storedName = existing?.stored_name ?? `${id}${kind.ext}`;
    const finalPath = join(this.dirFor(expected), storedName);
    const tmp = `${finalPath}.importing`;
    copyFileSync(sourcePath, tmp);
    if (sha256File(tmp) !== sha) {
      unlinkSync(tmp);
      throw new AppError('MEDIA_COPY_FAILED', 'File changed while copying. Try again.');
    }
    renameSync(tmp, finalPath);
    if (existing) return existing; // file restored for an existing record
    try {
      this.ctx.db
        .prepare('INSERT INTO media_assets (id, kind, sha256, original_name, stored_name, mime, size_bytes, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, expected, sha, basename(sourcePath).slice(0, 200), storedName, kind.mime, stat.size, durationMs, this.ctx.clock.nowIso());
    } catch (e) {
      try { unlinkSync(finalPath); } catch { /* ignore */ }
      throw e;
    }
    audit(this.ctx, 'media.import', { type: 'media', id }, { kind: expected, name: basename(sourcePath), sizeBytes: stat.size }, actor);
    return this.get(id)!;
  }

  referenceCount(id: string): number {
    const row = this.ctx.db
      .prepare(`SELECT (SELECT COUNT(*) FROM question_versions WHERE audio_asset_id = ?) +
                       (SELECT COUNT(*) FROM app_settings WHERE key = 'settings' AND value_json LIKE '%' || ? || '%') AS n`)
      .get(id, id) as { n: number };
    return row.n;
  }

  toDto(row: AssetRow): MediaAssetDto {
    return {
      id: row.id, kind: row.kind, originalName: row.original_name, mime: row.mime, sizeBytes: row.size_bytes, durationMs: row.duration_ms,
      url: MediaService.url(row.id), createdAt: row.created_at, referenceCount: this.referenceCount(row.id), fileExists: existsSync(this.filePath(row)),
    };
  }

  list(): MediaAssetDto[] {
    return (this.ctx.db.prepare('SELECT * FROM media_assets ORDER BY created_at DESC').all() as AssetRow[]).map((r) => this.toDto(r));
  }

  missing(): AssetRow[] {
    return (this.ctx.db.prepare('SELECT * FROM media_assets').all() as AssetRow[]).filter((r) => !existsSync(this.filePath(r)));
  }

  /** Removes assets referenced by nothing (no question version of any status, no branding) and stray files. */
  cleanupUnreferenced(dryRun: boolean): { assets: string[]; strayFiles: string[] } {
    const rows = this.ctx.db.prepare('SELECT * FROM media_assets').all() as AssetRow[];
    const unreferenced = rows.filter((r) => this.referenceCount(r.id) === 0);
    const known = new Set(rows.map((r) => r.stored_name));
    const stray: string[] = [];
    for (const kind of ['audio', 'image'] as const) {
      for (const f of readdirSync(this.dirFor(kind))) if (!known.has(f) && !f.endsWith('.importing')) stray.push(join(this.dirFor(kind), f));
    }
    if (!dryRun) {
      const del = this.ctx.db.prepare('DELETE FROM media_assets WHERE id = ?');
      for (const r of unreferenced) {
        this.ctx.db.transaction(() => del.run(r.id))();
        try { unlinkSync(this.filePath(r)); } catch { /* already gone */ }
      }
      for (const f of stray) try { unlinkSync(f); } catch { /* ignore */ }
      audit(this.ctx, 'media.cleanup', { type: 'media' }, { removedAssets: unreferenced.length, removedStrayFiles: stray.length });
    }
    return { assets: unreferenced.map((r) => `${r.original_name} (${r.kind})`), strayFiles: stray.map((s) => basename(s)) };
  }

  extOf(row: AssetRow): string { return extname(row.stored_name); }
}

export type { AssetRow };
