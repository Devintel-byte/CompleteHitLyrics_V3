import {
  EMPTY_DRAFT, hasErrors, validatePack, validateQuestionForPublish, DEFAULT_DIFFICULTY_SEQUENCE,
  type Difficulty, type PackQuestionFacts, type PackRoundDraft, type QuestionDraft, type ValidationIssue,
} from '@shared/content';
import type { PackListItem, PackVersionDto, QuestionVersionDto, SongListItem } from '@shared/ipc';
import { AppError, audit, json, newId, type Ctx } from './core';
import type { MediaService } from './media-service';
import type { SettingsService } from './settings-service';

type Status = 'draft' | 'published' | 'archived';

export interface QvRow {
  id: string; song_id: string; version: number; status: Status; internal_title: string; song_title: string; artist: string; genre: string;
  tags_json: string; difficulty: Difficulty; audio_asset_id: string | null; listening_start_ms: number | null; cut_ms: number | null;
  reveal_end_ms: number | null; correct_option_id: string | null; approval_notes: string; rights_notes: string;
  created_at: string; updated_at: string; published_at: string | null;
  captions_srt: string | null; captions_offset_ms: number; captions_name: string | null;
}
interface OptionRow { id: string; question_version_id: string; position: number; text: string }
interface PackVersionRow { id: string; pack_id: string; version: number; status: Status; created_at: string; updated_at: string; published_at: string | null }
interface PackRoundRow { id: string; pack_version_id: string; position: number; question_version_id: string | null; warmup_text: string; difficulty: Difficulty; reveal_metadata: 'hide' | 'show' }

export class ContentService {
  constructor(private readonly ctx: Ctx, private readonly media: MediaService, private readonly settings: SettingsService) {}

  // ------------------------------------------------------------------ questions
  private qv(id: string): QvRow {
    const row = this.ctx.db.prepare('SELECT * FROM question_versions WHERE id = ?').get(id) as QvRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'Question version not found.');
    return row;
  }
  options(versionId: string): OptionRow[] {
    return this.ctx.db.prepare('SELECT * FROM answer_options WHERE question_version_id = ? ORDER BY position').all(versionId) as OptionRow[];
  }

  rowToDraft(row: QvRow, opts = this.options(row.id)): QuestionDraft {
    const answers: [string, string, string] = ['', '', ''];
    let correctIndex: number | null = null;
    for (const o of opts) {
      answers[o.position as 0 | 1 | 2] = o.text;
      if (o.id === row.correct_option_id) correctIndex = o.position;
    }
    return {
      internalTitle: row.internal_title, songTitle: row.song_title, artist: row.artist, genre: row.genre, tags: json<string[]>(row.tags_json, []),
      difficulty: row.difficulty, audioAssetId: row.audio_asset_id, listeningStartMs: row.listening_start_ms, cutMs: row.cut_ms,
      revealEndMs: row.reveal_end_ms, answers, correctIndex, approvalNotes: row.approval_notes, rightsNotes: row.rights_notes,
      captionsSrt: row.captions_srt, captionsOffsetMs: row.captions_offset_ms ?? 0, captionsName: row.captions_name,
    };
  }

  issuesFor(row: QvRow): ValidationIssue[] {
    return validateQuestionForPublish(this.rowToDraft(row), this.media.facts(row.audio_asset_id));
  }

  toDto(row: QvRow): QuestionVersionDto {
    const opts = this.options(row.id);
    const asset = row.audio_asset_id ? this.media.get(row.audio_asset_id) : undefined;
    const draft = this.rowToDraft(row, opts);
    return {
      id: row.id, songId: row.song_id, version: row.version, status: row.status, draft,
      optionIds: [opts[0]?.id ?? '', opts[1]?.id ?? '', opts[2]?.id ?? ''],
      createdAt: row.created_at, updatedAt: row.updated_at, publishedAt: row.published_at,
      issues: validateQuestionForPublish(draft, this.media.facts(row.audio_asset_id)),
      audio: asset ? this.media.toDto(asset) : null,
    };
  }

  private insertVersion(songId: string, version: number, draft: QuestionDraft): string {
    const id = newId();
    const now = this.ctx.clock.nowIso();
    this.ctx.db
      .prepare(`INSERT INTO question_versions (id, song_id, version, status, internal_title, song_title, artist, genre, tags_json, difficulty,
                 audio_asset_id, listening_start_ms, cut_ms, reveal_end_ms, correct_option_id, approval_notes, rights_notes, created_at, updated_at,
                 captions_srt, captions_offset_ms, captions_name)
                VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, songId, version, draft.internalTitle, draft.songTitle, draft.artist, draft.genre, JSON.stringify(draft.tags), draft.difficulty,
        draft.audioAssetId, draft.listeningStartMs, draft.cutMs, draft.revealEndMs, draft.approvalNotes, draft.rightsNotes, now, now,
        draft.captionsSrt, draft.captionsOffsetMs, draft.captionsName);
    this.writeOptions(id, draft);
    return id;
  }

  private writeOptions(versionId: string, draft: QuestionDraft): void {
    const existing = this.options(versionId);
    const upsert = this.ctx.db.prepare('INSERT INTO answer_options (id, question_version_id, position, text) VALUES (?, ?, ?, ?) ON CONFLICT(question_version_id, position) DO UPDATE SET text = excluded.text');
    const ids = [0, 1, 2].map((pos) => existing.find((o) => o.position === pos)?.id ?? newId());
    ids.forEach((id, pos) => upsert.run(id, versionId, pos, draft.answers[pos]!.trim()));
    const correctId = draft.correctIndex === null ? null : ids[draft.correctIndex]!;
    this.ctx.db.prepare('UPDATE question_versions SET correct_option_id = ? WHERE id = ?').run(correctId, versionId);
  }

  private assertAsset(id: string | null): void {
    if (id && !this.media.get(id)) throw new AppError('MEDIA_NOT_FOUND', 'Selected audio asset does not exist.');
    if (id && this.media.get(id)?.kind !== 'audio') throw new AppError('MEDIA_INVALID', 'Selected asset is not audio.');
  }

  createSong(draft: QuestionDraft, actor = 'operator'): QuestionVersionDto {
    this.assertAsset(draft.audioAssetId);
    const songId = newId();
    const versionId = this.ctx.db.transaction(() => {
      this.ctx.db.prepare('INSERT INTO songs (id, internal_title, created_at) VALUES (?, ?, ?)').run(songId, draft.internalTitle, this.ctx.clock.nowIso());
      return this.insertVersion(songId, 1, draft);
    })();
    audit(this.ctx, 'song.create', { type: 'song', id: songId }, { title: draft.internalTitle }, actor);
    return this.toDto(this.qv(versionId));
  }

  saveDraft(versionId: string, draft: QuestionDraft): QuestionVersionDto {
    const row = this.qv(versionId);
    if (row.status !== 'draft') throw new AppError('IMMUTABLE', 'Published versions cannot be edited. Create a new draft instead.');
    this.assertAsset(draft.audioAssetId);
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(`UPDATE question_versions SET internal_title = ?, song_title = ?, artist = ?, genre = ?, tags_json = ?, difficulty = ?, audio_asset_id = ?,
                  listening_start_ms = ?, cut_ms = ?, reveal_end_ms = ?, approval_notes = ?, rights_notes = ?, updated_at = ?,
                  captions_srt = ?, captions_offset_ms = ?, captions_name = ? WHERE id = ?`)
        .run(draft.internalTitle, draft.songTitle, draft.artist, draft.genre, JSON.stringify(draft.tags), draft.difficulty, draft.audioAssetId,
          draft.listeningStartMs, draft.cutMs, draft.revealEndMs, draft.approvalNotes, draft.rightsNotes, this.ctx.clock.nowIso(),
          draft.captionsSrt, draft.captionsOffsetMs, draft.captionsName, versionId);
      this.ctx.db.prepare('UPDATE songs SET internal_title = ? WHERE id = ?').run(draft.internalTitle, row.song_id);
      this.writeOptions(versionId, draft);
    })();
    return this.toDto(this.qv(versionId));
  }

  /** Editing published content starts a new draft version; the published one is untouched. */
  newDraftFrom(versionId: string): QuestionVersionDto {
    const src = this.qv(versionId);
    const existingDraft = this.ctx.db.prepare("SELECT id FROM question_versions WHERE song_id = ? AND status = 'draft'").get(src.song_id) as { id: string } | undefined;
    if (existingDraft) return this.toDto(this.qv(existingDraft.id));
    const next = (this.ctx.db.prepare('SELECT MAX(version) AS v FROM question_versions WHERE song_id = ?').get(src.song_id) as { v: number }).v + 1;
    const id = this.ctx.db.transaction(() => this.insertVersion(src.song_id, next, this.rowToDraft(src)))();
    return this.toDto(this.qv(id));
  }

  duplicateSong(songId: string): QuestionVersionDto {
    const latest = this.latestVersion(songId);
    const draft = this.rowToDraft(latest);
    return this.createSong({ ...draft, internalTitle: `${draft.internalTitle} (copy)`.slice(0, 120) });
  }

  deleteDraft(versionId: string): void {
    const row = this.qv(versionId);
    if (row.status !== 'draft') throw new AppError('IMMUTABLE', 'Only drafts can be deleted.');
    const used = this.ctx.db.prepare('SELECT COUNT(*) AS n FROM pack_rounds WHERE question_version_id = ?').get(versionId) as { n: number };
    if (used.n > 0) throw new AppError('IN_USE', 'This draft is referenced by a pack draft.');
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('DELETE FROM question_versions WHERE id = ?').run(versionId);
      const remaining = this.ctx.db.prepare('SELECT COUNT(*) AS n FROM question_versions WHERE song_id = ?').get(row.song_id) as { n: number };
      if (remaining.n === 0) this.ctx.db.prepare('DELETE FROM songs WHERE id = ?').run(row.song_id);
    })();
    audit(this.ctx, 'song.delete_draft', { type: 'question_version', id: versionId });
  }

  publish(versionId: string, actor = 'operator'): QuestionVersionDto {
    const row = this.qv(versionId);
    if (row.status !== 'draft') throw new AppError('INVALID_STATE', 'Only drafts can be published.');
    const issues = this.issuesFor(row);
    if (hasErrors(issues)) throw new AppError('VALIDATION', 'This question cannot be published yet.', issues.filter((i) => i.severity === 'error').map((i) => i.message));
    this.ctx.db.transaction(() => {
      // Previously published versions of this song are retired (kept for history).
      this.ctx.db.prepare("UPDATE question_versions SET status = 'archived' WHERE song_id = ? AND status = 'published'").run(row.song_id);
      this.ctx.db.prepare("UPDATE question_versions SET status = 'published', published_at = ?, updated_at = ? WHERE id = ?").run(this.ctx.clock.nowIso(), this.ctx.clock.nowIso(), versionId);
    })();
    audit(this.ctx, 'question.publish', { type: 'question_version', id: versionId }, { songId: row.song_id, version: row.version }, actor);
    return this.toDto(this.qv(versionId));
  }

  archiveSong(songId: string): void {
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('UPDATE songs SET archived_at = ? WHERE id = ? AND archived_at IS NULL').run(this.ctx.clock.nowIso(), songId);
      this.ctx.db.prepare("UPDATE question_versions SET status = 'archived' WHERE song_id = ? AND status = 'published'").run(songId);
    })();
    audit(this.ctx, 'song.archive', { type: 'song', id: songId });
  }

  unarchiveSong(songId: string): void {
    const song = this.ctx.db.prepare('SELECT archived_at FROM songs WHERE id = ?').get(songId) as { archived_at: string | null } | undefined;
    if (!song) throw new AppError('NOT_FOUND', 'Song not found.');
    if (!song.archived_at) throw new AppError('INVALID_STATE', 'This song is not disabled.');
    this.ctx.db.prepare('UPDATE songs SET archived_at = NULL WHERE id = ?').run(songId);
    audit(this.ctx, 'song.unarchive', { type: 'song', id: songId });
  }

  /**
   * Reasons this song cannot be permanently deleted, empty when it can.
   * History is never rewritten: a song that any pack references or that any player has actually played is kept.
   */
  deleteSongBlockers(songId: string): string[] {
    const versions = this.ctx.db.prepare('SELECT id FROM question_versions WHERE song_id = ?').all(songId) as { id: string }[];
    if (versions.length === 0) throw new AppError('NOT_FOUND', 'Song not found.');
    const ids = versions.map((v) => v.id);
    const placeholders = ids.map(() => '?').join(', ');
    const packs = this.ctx.db.prepare(
      `SELECT DISTINCT p.name AS name, pv.version AS version, pv.status AS status FROM pack_rounds pr
       JOIN pack_versions pv ON pv.id = pr.pack_version_id JOIN packs p ON p.id = pv.pack_id
       WHERE pr.question_version_id IN (${placeholders}) ORDER BY p.name`,
    ).all(...ids) as { name: string; version: number; status: Status }[];
    const played = this.ctx.db.prepare(
      `SELECT COUNT(DISTINCT session_id) AS n FROM session_rounds WHERE question_version_id IN (${placeholders})`,
    ).get(...ids) as { n: number };
    const blockers: string[] = [];
    for (const p of packs) blockers.push(`Used by pack "${p.name}" v${p.version} (${p.status}).`);
    if (played.n > 0) blockers.push(`Played in ${played.n} recorded session(s).`);
    return blockers;
  }

  /** Permanently removes a song, every version and its answers. Only possible when nothing references it. */
  deleteSong(songId: string): void {
    const blockers = this.deleteSongBlockers(songId);
    if (blockers.length > 0) throw new AppError('IN_USE', 'This song is in use and cannot be deleted. Disable it instead.', blockers);
    const title = (this.ctx.db.prepare('SELECT internal_title FROM songs WHERE id = ?').get(songId) as { internal_title: string }).internal_title;
    this.ctx.db.transaction(() => {
      // answer_options cascade with their version; media is left in place for "Media cleanup" to sweep.
      this.ctx.db.prepare('DELETE FROM question_versions WHERE song_id = ?').run(songId);
      this.ctx.db.prepare('DELETE FROM songs WHERE id = ?').run(songId);
    })();
    audit(this.ctx, 'song.delete', { type: 'song', id: songId }, { internalTitle: title });
  }

  latestVersion(songId: string): QvRow {
    const row = this.ctx.db.prepare('SELECT * FROM question_versions WHERE song_id = ? ORDER BY version DESC LIMIT 1').get(songId) as QvRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'Song not found.');
    return row;
  }

  getSong(songId: string) {
    const song = this.ctx.db.prepare('SELECT * FROM songs WHERE id = ?').get(songId) as { id: string; internal_title: string; archived_at: string | null } | undefined;
    if (!song) throw new AppError('NOT_FOUND', 'Song not found.');
    const versions = (this.ctx.db.prepare('SELECT * FROM question_versions WHERE song_id = ? ORDER BY version DESC').all(songId) as QvRow[]).map((r) => this.toDto(r));
    return { songId, internalTitle: song.internal_title, archived: !!song.archived_at, versions };
  }

  listSongs(filter: { search: string; status: 'all' | Status; difficulty: 'all' | Difficulty }): SongListItem[] {
    const songs = this.ctx.db.prepare('SELECT * FROM songs ORDER BY internal_title COLLATE NOCASE').all() as { id: string; internal_title: string; archived_at: string | null }[];
    const q = filter.search.trim().toLowerCase();
    const out: SongListItem[] = [];
    for (const s of songs) {
      const versions = this.ctx.db.prepare('SELECT * FROM question_versions WHERE song_id = ? ORDER BY version DESC').all(s.id) as QvRow[];
      const latest = versions[0];
      if (!latest) continue;
      const published = versions.find((v) => v.status === 'published');
      const tags = json<string[]>(latest.tags_json, []);
      const status: Status = s.archived_at ? 'archived' : published ? 'published' : latest.status;
      if (filter.status !== 'all' && status !== filter.status) continue;
      if (filter.difficulty !== 'all' && latest.difficulty !== filter.difficulty) continue;
      const hay = [latest.internal_title, latest.song_title, latest.artist, latest.genre, ...tags].join(' ').toLowerCase();
      if (q && !hay.includes(q)) continue;
      out.push({
        songId: s.id, internalTitle: latest.internal_title, songTitle: latest.song_title, artist: latest.artist, genre: latest.genre, tags,
        difficulty: latest.difficulty, latestVersion: latest.version, latestStatus: status, publishedVersionId: published?.id ?? null,
        hasDraft: versions.some((v) => v.status === 'draft'), archived: !!s.archived_at,
        issueCount: this.issuesFor(latest).filter((i) => i.severity === 'error').length, updatedAt: latest.updated_at,
      });
    }
    return out;
  }

  publishedQuestions() {
    return (this.ctx.db.prepare("SELECT * FROM question_versions WHERE status = 'published' ORDER BY internal_title COLLATE NOCASE").all() as QvRow[]).map((r) => ({
      id: r.id, songId: r.song_id, label: `${r.internal_title} — ${r.artist}`, difficulty: r.difficulty, version: r.version,
    }));
  }

  questionFacts(id: string): PackQuestionFacts | undefined {
    const row = this.ctx.db.prepare('SELECT * FROM question_versions WHERE id = ?').get(id) as QvRow | undefined;
    if (!row) return undefined;
    return { id, status: row.status, difficulty: row.difficulty, songId: row.song_id, label: row.internal_title, publishIssues: this.issuesFor(row) };
  }

  // ------------------------------------------------------------------ packs
  private pv(id: string): PackVersionRow {
    const row = this.ctx.db.prepare('SELECT * FROM pack_versions WHERE id = ?').get(id) as PackVersionRow | undefined;
    if (!row) throw new AppError('NOT_FOUND', 'Pack version not found.');
    return row;
  }
  packRounds(packVersionId: string): PackRoundRow[] {
    return this.ctx.db.prepare('SELECT * FROM pack_rounds WHERE pack_version_id = ? ORDER BY position').all(packVersionId) as PackRoundRow[];
  }
  private roundsAsDraft(rows: PackRoundRow[]): PackRoundDraft[] {
    return rows.map((r) => ({ questionVersionId: r.question_version_id, warmupText: r.warmup_text, difficulty: r.difficulty, revealMetadata: r.reveal_metadata }));
  }

  /** For a published pack, the round count is the one it was built for; for drafts, the current setting. */
  validatePackVersion(id: string, expectedRounds = this.settings.get().gameplay.songsPerSession): ValidationIssue[] {
    return validatePack(this.roundsAsDraft(this.packRounds(id)), expectedRounds, (q) => this.questionFacts(q));
  }

  packDto(row: PackVersionRow): PackVersionDto {
    const rounds = this.packRounds(row.id);
    return {
      id: row.id, packId: row.pack_id, version: row.version, status: row.status, createdAt: row.created_at, publishedAt: row.published_at,
      isActive: this.settings.livePackVersionIds().includes(row.id), issues: this.validatePackVersion(row.id),
      rounds: rounds.map((r) => ({
        position: r.position, questionVersionId: r.question_version_id, warmupText: r.warmup_text, difficulty: r.difficulty, revealMetadata: r.reveal_metadata,
        questionLabel: r.question_version_id ? (this.questionFacts(r.question_version_id)?.label ?? null) : null,
      })),
    };
  }

  createPack(name: string): PackVersionDto {
    const packId = newId();
    const pvId = newId();
    const now = this.ctx.clock.nowIso();
    const s = this.settings.get();
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('INSERT INTO packs (id, name, created_at) VALUES (?, ?, ?)').run(packId, name, now);
      this.ctx.db.prepare("INSERT INTO pack_versions (id, pack_id, version, status, created_at, updated_at) VALUES (?, ?, 1, 'draft', ?, ?)").run(pvId, packId, now, now);
      const ins = this.ctx.db.prepare('INSERT INTO pack_rounds (id, pack_version_id, position, question_version_id, warmup_text, difficulty, reveal_metadata) VALUES (?, ?, ?, NULL, ?, ?, ?)');
      for (let i = 0; i < s.gameplay.songsPerSession; i++) {
        ins.run(newId(), pvId, i, s.copy.warmupDefaults[i] ?? s.copy.warmupDefaults.at(-1) ?? '', DEFAULT_DIFFICULTY_SEQUENCE[i] ?? 'hardest', 'show');
      }
    })();
    audit(this.ctx, 'pack.create', { type: 'pack', id: packId }, { name });
    return this.packDto(this.pv(pvId));
  }

  savePackDraft(packVersionId: string, rounds: PackRoundDraft[]): PackVersionDto {
    const row = this.pv(packVersionId);
    if (row.status !== 'draft') throw new AppError('IMMUTABLE', 'Published packs cannot be edited. Create a new draft instead.');
    for (const r of rounds) if (r.questionVersionId && !this.questionFacts(r.questionVersionId)) throw new AppError('NOT_FOUND', 'A round references a missing question.');
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('DELETE FROM pack_rounds WHERE pack_version_id = ?').run(packVersionId);
      const ins = this.ctx.db.prepare('INSERT INTO pack_rounds (id, pack_version_id, position, question_version_id, warmup_text, difficulty, reveal_metadata) VALUES (?, ?, ?, ?, ?, ?, ?)');
      rounds.forEach((r, i) => ins.run(newId(), packVersionId, i, r.questionVersionId, r.warmupText, r.difficulty, r.revealMetadata));
      this.ctx.db.prepare('UPDATE pack_versions SET updated_at = ? WHERE id = ?').run(this.ctx.clock.nowIso(), packVersionId);
    })();
    return this.packDto(this.pv(packVersionId));
  }

  newPackDraft(packVersionId: string): PackVersionDto {
    const src = this.pv(packVersionId);
    const existing = this.ctx.db.prepare("SELECT * FROM pack_versions WHERE pack_id = ? AND status = 'draft'").get(src.pack_id) as PackVersionRow | undefined;
    if (existing) return this.packDto(existing);
    const next = (this.ctx.db.prepare('SELECT MAX(version) AS v FROM pack_versions WHERE pack_id = ?').get(src.pack_id) as { v: number }).v + 1;
    const id = newId();
    const now = this.ctx.clock.nowIso();
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare("INSERT INTO pack_versions (id, pack_id, version, status, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?)").run(id, src.pack_id, next, now, now);
      const ins = this.ctx.db.prepare('INSERT INTO pack_rounds (id, pack_version_id, position, question_version_id, warmup_text, difficulty, reveal_metadata) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const r of this.packRounds(packVersionId)) ins.run(newId(), id, r.position, r.question_version_id, r.warmup_text, r.difficulty, r.reveal_metadata);
    })();
    return this.packDto(this.pv(id));
  }

  publishPack(packVersionId: string, actor = 'operator'): PackVersionDto {
    const row = this.pv(packVersionId);
    if (row.status !== 'draft') throw new AppError('INVALID_STATE', 'Only drafts can be published.');
    const issues = this.validatePackVersion(packVersionId);
    if (hasErrors(issues)) throw new AppError('VALIDATION', 'This pack cannot be published yet.', issues.filter((i) => i.severity === 'error').map((i) => i.message));
    this.ctx.db.prepare("UPDATE pack_versions SET status = 'published', published_at = ?, updated_at = ? WHERE id = ?").run(this.ctx.clock.nowIso(), this.ctx.clock.nowIso(), packVersionId);
    audit(this.ctx, 'pack.publish', { type: 'pack_version', id: packVersionId }, { packId: row.pack_id, version: row.version }, actor);
    return this.packDto(this.pv(packVersionId));
  }

  activatePack(packVersionId: string, actor = 'operator'): void {
    const row = this.pv(packVersionId);
    if (row.status !== 'published') throw new AppError('INVALID_STATE', 'Only published pack versions can be made live.');
    const issues = this.validatePackVersion(packVersionId);
    if (hasErrors(issues)) throw new AppError('VALIDATION', 'This pack does not match current settings.', issues.filter((i) => i.severity === 'error').map((i) => i.message));
    // Adds this pack to the live set. Only one version of a pack is live at a time, so a newer
    // version replaces the older one rather than doubling that pack's share of the draw.
    const sameP = new Set((this.ctx.db.prepare('SELECT id FROM pack_versions WHERE pack_id = ?').all(row.pack_id) as { id: string }[]).map((v) => v.id));
    const live = this.settings.livePackVersionIds().filter((id) => !sameP.has(id));
    this.settings.setLivePackVersionIds([...live, packVersionId]);
    audit(this.ctx, 'pack.activate', { type: 'pack_version', id: packVersionId }, { live: live.length + 1 }, actor);
  }

  /** Takes a pack version off the live set. New sessions stop drawing songs from it. */
  deactivatePack(packVersionId: string, actor = 'operator'): void {
    const live = this.settings.livePackVersionIds();
    if (!live.includes(packVersionId)) return;
    this.settings.setLivePackVersionIds(live.filter((id) => id !== packVersionId));
    audit(this.ctx, 'pack.deactivate', { type: 'pack_version', id: packVersionId }, { live: live.length - 1 }, actor);
  }

  archivePack(packId: string): void {
    const live = this.settings.livePackVersionIds();
    const versions = this.ctx.db.prepare('SELECT id FROM pack_versions WHERE pack_id = ?').all(packId) as { id: string }[];
    if (versions.some((v) => live.includes(v.id))) throw new AppError('IN_USE', 'This pack is live. Take it off live first.');
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('UPDATE packs SET archived_at = ? WHERE id = ?').run(this.ctx.clock.nowIso(), packId);
      this.ctx.db.prepare("UPDATE pack_versions SET status = 'archived' WHERE pack_id = ? AND status = 'published'").run(packId);
    })();
    audit(this.ctx, 'pack.archive', { type: 'pack', id: packId });
  }

  listPacks(): PackListItem[] {
    const live = this.settings.livePackVersionIds();
    const packs = this.ctx.db.prepare('SELECT * FROM packs ORDER BY name COLLATE NOCASE').all() as { id: string; name: string; archived_at: string | null }[];
    return packs.map((p) => ({
      packId: p.id, name: p.name, archived: !!p.archived_at,
      versions: (this.ctx.db.prepare(
        `SELECT pv.id, pv.version, pv.status, (SELECT COUNT(*) FROM pack_rounds pr WHERE pr.pack_version_id = pv.id) AS roundCount
         FROM pack_versions pv WHERE pv.pack_id = ? ORDER BY pv.version DESC`,
      ).all(p.id) as { id: string; version: number; status: string; roundCount: number }[])
        .map((v) => ({ ...v, isActive: live.includes(v.id) })),
    }));
  }

  getPack(packId: string) {
    const p = this.ctx.db.prepare('SELECT * FROM packs WHERE id = ?').get(packId) as { id: string; name: string } | undefined;
    if (!p) throw new AppError('NOT_FOUND', 'Pack not found.');
    const versions = (this.ctx.db.prepare('SELECT * FROM pack_versions WHERE pack_id = ? ORDER BY version DESC').all(packId) as PackVersionRow[]).map((v) => this.packDto(v));
    return { packId, name: p.name, versions };
  }

  packName(packVersionId: string): { name: string; version: number } | null {
    return (this.ctx.db.prepare('SELECT p.name, v.version FROM pack_versions v JOIN packs p ON p.id = v.pack_id WHERE v.id = ?').get(packVersionId) as { name: string; version: number } | undefined) ?? null;
  }

  // ------------------------------------------------------------------ readiness
  /**
   * Ready when at least one pack is live and every live pack is playable. A broken live pack blocks
   * play rather than being skipped silently, so the operator always knows what the draw contains.
   */
  readiness(): { ready: boolean; reasons: string[]; livePackVersionIds: string[] } {
    const reasons: string[] = [];
    const live = this.settings.livePackVersionIds();
    if (live.length === 0) reasons.push('No pack is live. Publish a pack and make it live.');
    for (const id of live) {
      const row = this.ctx.db.prepare('SELECT status FROM pack_versions WHERE id = ?').get(id) as { status: Status } | undefined;
      if (!row) { reasons.push('A live pack no longer exists. Take it off live in Packs.'); continue; }
      const name = this.packName(id);
      const label = name ? `"${name.name}" v${name.version}` : 'A live pack';
      if (row.status !== 'published') reasons.push(`${label} is not published.`);
      for (const i of this.validatePackVersion(id)) if (i.severity === 'error') reasons.push(live.length > 1 ? `${label}: ${i.message}` : i.message);
    }
    return { ready: reasons.length === 0, reasons, livePackVersionIds: live };
  }

  invalidPublishedContent(): { label: string; issues: string[] }[] {
    return (this.ctx.db.prepare("SELECT * FROM question_versions WHERE status = 'published'").all() as QvRow[])
      .map((r) => ({ label: r.internal_title, issues: this.issuesFor(r).filter((i) => i.severity === 'error').map((i) => i.message) }))
      .filter((x) => x.issues.length > 0);
  }
}

export { EMPTY_DRAFT };
