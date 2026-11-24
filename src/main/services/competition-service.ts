import { createHash } from 'node:crypto';
import { rankEntries } from '@shared/ranking';
import { competitionConfig, type Settings } from '@shared/settings';
import type { CompetitionDto, LeaderboardView } from '@shared/ipc';
import { AppError, audit, json, newId, type Ctx } from './core';
import type { ContentService } from './content-service';

interface CompetitionRow {
  id: string; name: string; pack_version_id: string; config_hash: string; config_json: string; status: 'active' | 'closed'; started_at: string; closed_at: string | null;
}

export function configHash(config: Record<string, unknown>): string {
  const canonical = JSON.stringify(Object.keys(config).sort().reduce<Record<string, unknown>>((o, k) => ((o[k] = config[k]), o), {}));
  return createHash('sha256').update(canonical).digest('hex');
}

/**
 * A competition freezes pack version, scoring and answer timer. When any of those change, a new
 * competition starts automatically, so incomparable sessions are never ranked together.
 */
export class CompetitionService {
  constructor(private readonly ctx: Ctx, private readonly content: ContentService) {}

  active(): CompetitionRow | undefined {
    return this.ctx.db.prepare("SELECT * FROM competitions WHERE status = 'active'").get() as CompetitionRow | undefined;
  }

  /** Must be called inside or before a session-creation transaction. Returns the competition id to attach. */
  ensureForCurrent(settings: Settings, packVersionId: string, roundCount: number): { id: string; rolled: boolean } {
    const config = competitionConfig(settings, packVersionId, roundCount);
    const hash = configHash(config);
    const current = this.active();
    if (current && current.config_hash === hash) return { id: current.id, rolled: false };
    const pack = this.content.packName(packVersionId);
    const date = this.ctx.clock.nowIso().slice(0, 16).replace('T', ' ');
    const created = this.create(`${pack ? `${pack.name} v${pack.version}` : 'Competition'} · ${date}`, packVersionId, config, hash, 'system');
    return { id: created, rolled: true };
  }

  private create(name: string, packVersionId: string, config: Record<string, unknown>, hash: string, actor: string): string {
    const id = newId();
    const now = this.ctx.clock.nowIso();
    this.ctx.db.transaction(() => {
      const prev = this.active();
      if (prev) this.ctx.db.prepare("UPDATE competitions SET status = 'closed', closed_at = ? WHERE id = ?").run(now, prev.id);
      this.ctx.db
        .prepare("INSERT INTO competitions (id, name, pack_version_id, config_hash, config_json, status, started_at) VALUES (?, ?, ?, ?, ?, 'active', ?)")
        .run(id, name, packVersionId, hash, JSON.stringify(config), now);
      audit(this.ctx, 'competition.start', { type: 'competition', id }, { name, closed: prev?.id ?? null, config }, actor);
    })();
    return id;
  }

  startNew(name: string, settings: Settings): CompetitionDto {
    const ready = this.content.readiness();
    if (!ready.activePackVersionId || !ready.ready) throw new AppError('NOT_READY', 'Make a valid pack live before starting a competition.');
    const config = competitionConfig(settings, ready.activePackVersionId, settings.gameplay.songsPerSession);
    const id = this.create(name, ready.activePackVersionId, config, configHash(config), 'operator');
    return this.list().find((c) => c.id === id)!;
  }

  list(): CompetitionDto[] {
    const rows = this.ctx.db.prepare('SELECT * FROM competitions ORDER BY started_at DESC').all() as CompetitionRow[];
    const count = this.ctx.db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE competition_id = ?');
    return rows.map((r) => ({
      id: r.id, name: r.name, status: r.status, startedAt: r.started_at, closedAt: r.closed_at, config: json(r.config_json, {}),
      sessionCount: (count.get(r.id) as { n: number }).n,
    }));
  }

  /** Only completed, non-excluded sessions of this competition are ranked. */
  leaderboard(competitionId: string | null, limit = 1000): LeaderboardView {
    if (!competitionId) return { competitionName: null, entries: [] };
    const comp = this.ctx.db.prepare('SELECT * FROM competitions WHERE id = ?').get(competitionId) as CompetitionRow | undefined;
    if (!comp) return { competitionName: null, entries: [] };
    const rows = this.ctx.db
      .prepare(`SELECT id, nickname, final_score, correct_count, total_answer_ms, started_at FROM sessions
                WHERE competition_id = ? AND status = 'completed' AND excluded = 0 AND final_score IS NOT NULL`)
      .all(competitionId) as { id: string; nickname: string; final_score: number; correct_count: number; total_answer_ms: number; started_at: string }[];
    const ranked = rankEntries(rows.map((r) => ({ sessionId: r.id, nickname: r.nickname, score: r.final_score, correctCount: r.correct_count, totalAnswerMs: r.total_answer_ms, startedAt: r.started_at })));
    return { competitionName: comp.name, entries: ranked.slice(0, limit) };
  }
}
