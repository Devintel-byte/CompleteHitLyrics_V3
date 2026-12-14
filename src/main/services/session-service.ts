import { randomInt } from 'node:crypto';
import { validateNickname, NICKNAME_ERRORS } from '@shared/nickname';
import { computeRoundScore, maximumScore, answerTimeMs, type RoundOutcome } from '@shared/scoring';
import { performanceTitle, SettingsSchema, type Settings } from '@shared/settings';
import { toCsv } from '@shared/text';
import type { AnswerResult, PendingRecovery, PlanRound, SessionDetail, SessionFilter, SessionListItem, SessionPlan, SessionStatus, SessionSummary } from '@shared/ipc';
import { buildSongCaptions, parseSrt, type SongCaptions } from '@shared/srt';
import { SessionFilterSchema } from '@shared/ipc';
import { AppError, audit, json, newId, type Ctx } from './core';
import type { ContentService } from './content-service';
import { MediaService } from './media-service';
import type { SettingsService } from './settings-service';

/** What is frozen into the session at creation: exact versions, visible order, correct ids. */
interface StoredPlanRound {
  roundIndex: number;
  /** The live pack this round was drawn from. Absent on sessions recorded before packs were mixed. */
  packVersionId?: string;
  questionVersionId: string;
  optionOrder: string[];
  correctOptionId: string;
  warmupText: string;
  difficulty: PlanRound['difficulty'];
  revealMetadata: 'hide' | 'show';
}

/*
 * The sessions table also has `competition_id`, `excluded` and `exclusion_reason` columns from when
 * the app had leaderboards. They are left in place so existing data and older backups still load,
 * but nothing reads or writes them any more (new sessions store NULL / 0).
 */
interface SessionRow {
  id: string; nickname: string; status: SessionStatus; pack_version_id: string; settings_json: string; plan_json: string;
  round_count: number; started_at: string; finished_at: string | null; final_score: number | null; correct_count: number | null; total_answer_ms: number | null;
  interruption_json: string | null; recovery_pending: number;
}
interface RoundRow {
  session_id: string; round_index: number; question_version_id: string; option_order_json: string; selected_option_id: string | null; outcome: RoundOutcome;
  response_ms: number | null; base_points: number; speed_bonus: number; round_score: number; recorded_at: string;
}
/** As stored. 'continue_unranked' is the persisted name for "carry on after an interruption"; kept so old records still read. */
interface Interruption { reason: string; roundIndex: number | null; at: string; decision?: 'continue_unranked' | 'end_session' | 'keep_interrupted' | 'mark_abandoned' }

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

export class SessionService {
  constructor(
    private readonly ctx: Ctx,
    private readonly settings: SettingsService,
    private readonly content: ContentService,
  ) {}

  private row(id: string): SessionRow {
    const r = this.ctx.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    if (!r) throw new AppError('NOT_FOUND', 'Session not found.');
    return r;
  }
  private rounds(id: string): RoundRow[] {
    return this.ctx.db.prepare('SELECT * FROM session_rounds WHERE session_id = ? ORDER BY round_index').all(id) as RoundRow[];
  }
  private frozenSettings(r: SessionRow): Settings { return SettingsSchema.parse(JSON.parse(r.settings_json)); }
  private plan(r: SessionRow): StoredPlanRound[] { return JSON.parse(r.plan_json) as StoredPlanRound[]; }

  hasActive(): SessionRow | undefined {
    return this.ctx.db.prepare("SELECT * FROM sessions WHERE finished_at IS NULL AND status IN ('active', 'interrupted') AND recovery_pending = 0 ORDER BY started_at DESC LIMIT 1").get() as SessionRow | undefined;
  }

  create(rawNickname: string): SessionPlan {
    const settings = this.settings.get();
    const nick = validateNickname(rawNickname, settings.gameplay.nicknameMaxLength);
    if (!nick.ok) throw new AppError('NICKNAME', NICKNAME_ERRORS[nick.reason]);
    const ready = this.content.readiness();
    if (!ready.ready || ready.livePackVersionIds.length === 0) throw new AppError('NOT_READY', 'The game is not ready. An operator is needed.', ready.reasons);
    const id = newId();
    const now = this.ctx.clock.nowIso();

    const plan: StoredPlanRound[] = this.drawRounds(ready.livePackVersionIds).map(({ packVersionId: pvId, slot }, i) => {
      const qvId = slot.question_version_id!;
      const qv = this.ctx.db.prepare('SELECT correct_option_id FROM question_versions WHERE id = ?').get(qvId) as { correct_option_id: string };
      const opts = this.content.options(qvId).map((o) => o.id);
      return {
        roundIndex: i, packVersionId: pvId, questionVersionId: qvId, optionOrder: settings.gameplay.shuffleOptions ? shuffle(opts) : opts,
        correctOptionId: qv.correct_option_id, warmupText: slot.warmup_text || settings.copy.warmupDefaults[i] || '', difficulty: slot.difficulty, revealMetadata: slot.reveal_metadata,
      };
    });
    // The sessions table keeps one pack per session; the first round's pack stands in for the mix,
    // and every round records its own pack in the plan.
    const packVersionId = plan[0]?.packVersionId ?? ready.livePackVersionIds[0]!;

    this.ctx.db.transaction(() => {
      // Only one live session at a time. A stale one (e.g. renderer reload) is preserved and flagged for the operator.
      const stale = this.ctx.db.prepare("SELECT id FROM sessions WHERE finished_at IS NULL AND status IN ('active','interrupted') AND recovery_pending = 0").all() as { id: string }[];
      for (const s of stale) this.flagForRecovery(s.id, 'superseded_by_new_session');
      this.ctx.db
        .prepare(`INSERT INTO sessions (id, nickname, status, pack_version_id, settings_json, plan_json, round_count, started_at)
                  VALUES (?, ?, 'active', ?, ?, ?, ?, ?)`)
        .run(id, nick.value, packVersionId, JSON.stringify(settings), JSON.stringify(plan), plan.length, now);
    })();
    this.ctx.log.info('session.created', { sessionId: id, packVersionId });
    return this.toPlan(this.row(id));
  }

  /**
   * Picks each round from the same round of a randomly chosen live pack, so the packs' easy-to-hard
   * order is kept while the songs vary from player to player. A song already drawn earlier in the
   * session is avoided whenever another live pack offers a different one for that round.
   * Readiness guarantees every live pack has the same, complete set of rounds.
   */
  private drawRounds(liveIds: readonly string[]): { packVersionId: string; slot: ReturnType<ContentService['packRounds']>[number] }[] {
    const packs = liveIds.map((pvId) => ({ pvId, slots: this.content.packRounds(pvId) }));
    const rounds = Math.min(...packs.map((p) => p.slots.length));
    const songOf = this.ctx.db.prepare('SELECT song_id FROM question_versions WHERE id = ?');
    const usedSongs = new Set<string>();
    const out: { packVersionId: string; slot: ReturnType<ContentService['packRounds']>[number] }[] = [];
    for (let i = 0; i < rounds; i++) {
      const candidates = packs
        .map((p) => ({ packVersionId: p.pvId, slot: p.slots[i]! }))
        .filter((c) => c.slot.question_version_id)
        .map((c) => ({ ...c, songId: (songOf.get(c.slot.question_version_id) as { song_id: string }).song_id }));
      const fresh = candidates.filter((c) => !usedSongs.has(c.songId));
      const pool = fresh.length > 0 ? fresh : candidates;
      const pick = pool[randomInt(pool.length)]!;
      usedSongs.add(pick.songId);
      out.push({ packVersionId: pick.packVersionId, slot: pick.slot });
    }
    return out;
  }

  private toPlan(r: SessionRow): SessionPlan {
    const settings = this.frozenSettings(r);
    const rounds: PlanRound[] = this.plan(r).map((p) => {
      const qv = this.ctx.db.prepare('SELECT * FROM question_versions WHERE id = ?').get(p.questionVersionId) as {
        audio_asset_id: string; listening_start_ms: number; cut_ms: number; reveal_end_ms: number; song_title: string; artist: string;
        captions_srt: string | null; captions_offset_ms: number | null;
      };
      const texts = new Map(this.content.options(p.questionVersionId).map((o) => [o.id, o.text]));
      return {
        roundIndex: p.roundIndex, questionVersionId: p.questionVersionId, audioUrl: MediaService.url(qv.audio_asset_id),
        listeningStartMs: qv.listening_start_ms, cutMs: qv.cut_ms, revealEndMs: qv.reveal_end_ms, warmupText: p.warmupText, difficulty: p.difficulty,
        options: p.optionOrder.map((oid) => ({ id: oid, text: texts.get(oid) ?? '' })),
        reveal: p.revealMetadata === 'show' ? { songTitle: qv.song_title, artist: qv.artist } : null,
        captions: this.captionsFor(qv, settings),
      };
    });
    return {
      sessionId: r.id, nickname: r.nickname, settings, rounds,
      maxScore: maximumScore(rounds.length, { correctAnswerPoints: settings.gameplay.correctPoints, maximumSpeedBonus: settings.gameplay.maxSpeedBonus }),
    };
  }

  /**
   * Builds the two caption windows for a round. Clamping happens here, in the main process, so text
   * at or past the cut point (the missing lyric) is never sent to the player window at all.
   */
  private captionsFor(
    qv: { captions_srt: string | null; captions_offset_ms: number | null; listening_start_ms: number; cut_ms: number; reveal_end_ms: number },
    settings: Settings,
  ): SongCaptions | null {
    if (!settings.captions.enabled || !qv.captions_srt) return null;
    try {
      const { cues } = parseSrt(qv.captions_srt);
      if (cues.length === 0) return null;
      const built = buildSongCaptions(cues, {
        listeningStartMs: qv.listening_start_ms,
        cutMs: qv.cut_ms,
        revealEndMs: qv.reveal_end_ms,
        offsetMs: qv.captions_offset_ms ?? 0,
      });
      if (!settings.captions.showOnReveal) return { listening: built.listening, reveal: [] };
      return built;
    } catch (e) {
      // Captions are decoration: a broken file must never stop a session starting.
      this.ctx.log.warn('captions.parse_failed', { error: e });
      return null;
    }
  }

  private assertPlayable(r: SessionRow): void {
    if (r.finished_at) throw new AppError('SESSION_FINISHED', 'This session has already finished.');
    const intr = json<Interruption | null>(r.interruption_json, null);
    if (r.status === 'active') return;
    if (r.status === 'interrupted' && intr?.decision === 'continue_unranked' && !r.recovery_pending) return;
    throw new AppError('SESSION_NOT_PLAYABLE', 'This session cannot accept answers.');
  }

  /**
   * Records an answer authoritatively. Idempotent: a repeated submit for the same round returns the stored result,
   * so points are never awarded twice. Rounds must be recorded in order.
   */
  submitAnswer(input: { sessionId: string; roundIndex: number; selectedOptionId: string | null; elapsedMs: number }): AnswerResult {
    const r = this.row(input.sessionId);
    const plan = this.plan(r);
    const slot = plan[input.roundIndex];
    if (!slot) throw new AppError('ROUND_INVALID', 'Round does not exist.');
    const existing = this.ctx.db.prepare('SELECT * FROM session_rounds WHERE session_id = ? AND round_index = ?').get(r.id, input.roundIndex) as RoundRow | undefined;
    if (existing) return this.toAnswerResult(r, slot, existing);
    this.assertPlayable(r);
    const recorded = (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM session_rounds WHERE session_id = ?').get(r.id) as { n: number }).n;
    if (input.roundIndex !== recorded) throw new AppError('ROUND_ORDER', 'Rounds must be answered in order.');
    if (input.selectedOptionId !== null && !slot.optionOrder.includes(input.selectedOptionId)) throw new AppError('OPTION_INVALID', 'Answer does not belong to this round.');

    const s = this.frozenSettings(r);
    const score = computeRoundScore(
      { answerDurationMs: s.gameplay.answerMs, correctAnswerPoints: s.gameplay.correctPoints, maximumSpeedBonus: s.gameplay.maxSpeedBonus },
      { selectedIsCorrect: input.selectedOptionId === null ? null : input.selectedOptionId === slot.correctOptionId, elapsedMs: input.elapsedMs },
    );
    const selected = score.outcome === 'timeout' ? null : input.selectedOptionId;
    this.ctx.db.transaction(() => {
      this.ctx.db
        .prepare(`INSERT INTO session_rounds (id, session_id, round_index, question_version_id, option_order_json, selected_option_id, outcome, response_ms, base_points, speed_bonus, round_score, recorded_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(newId(), r.id, input.roundIndex, slot.questionVersionId, JSON.stringify(slot.optionOrder), selected, score.outcome, score.responseMs,
          score.basePoints, score.speedBonus, score.roundScore, this.ctx.clock.nowIso());
    })();
    const row = this.ctx.db.prepare('SELECT * FROM session_rounds WHERE session_id = ? AND round_index = ?').get(r.id, input.roundIndex) as RoundRow;
    return this.toAnswerResult(r, slot, row);
  }

  private toAnswerResult(r: SessionRow, slot: StoredPlanRound, row: RoundRow): AnswerResult {
    const total = (this.ctx.db.prepare('SELECT COALESCE(SUM(round_score), 0) AS t FROM session_rounds WHERE session_id = ?').get(r.id) as { t: number }).t;
    return {
      roundIndex: row.round_index, outcome: row.outcome, correctOptionId: slot.correctOptionId, selectedOptionId: row.selected_option_id,
      basePoints: row.base_points, speedBonus: row.speed_bonus, roundScore: row.round_score, totalScore: total, responseMs: row.response_ms ?? 0,
    };
  }

  confirmRound(sessionId: string, roundIndex: number): { saved: true } {
    const exists = this.ctx.db.prepare('SELECT 1 FROM session_rounds WHERE session_id = ? AND round_index = ?').get(sessionId, roundIndex);
    if (!exists) throw new AppError('ROUND_NOT_SAVED', 'The round result was not saved.');
    return { saved: true };
  }

  /** An interrupted round is recorded as 'interrupted' (not a wrong answer) and is never replayed. */
  interruptRound(sessionId: string, roundIndex: number, reason: string): { recorded: boolean } {
    const r = this.row(sessionId);
    if (r.finished_at) return { recorded: false };
    const plan = this.plan(r);
    const slot = plan[roundIndex];
    let recorded = false;
    this.ctx.db.transaction(() => {
      const count = (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM session_rounds WHERE session_id = ?').get(r.id) as { n: number }).n;
      if (slot && count === roundIndex) {
        this.ctx.db
          .prepare(`INSERT INTO session_rounds (id, session_id, round_index, question_version_id, option_order_json, selected_option_id, outcome, response_ms, base_points, speed_bonus, round_score, recorded_at)
                    VALUES (?, ?, ?, ?, ?, NULL, 'interrupted', NULL, 0, 0, 0, ?)`)
          .run(newId(), r.id, roundIndex, slot.questionVersionId, JSON.stringify(slot.optionOrder), this.ctx.clock.nowIso());
        recorded = true;
      }
      const intr: Interruption = { reason, roundIndex, at: this.ctx.clock.nowIso() };
      this.ctx.db.prepare("UPDATE sessions SET status = 'interrupted', interruption_json = ? WHERE id = ?").run(JSON.stringify(intr), r.id);
    })();
    audit(this.ctx, 'session.interrupted', { type: 'session', id: r.id }, { reason, roundIndex }, 'system');
    this.ctx.log.warn('session.interrupted', { sessionId: r.id, reason, roundIndex });
    return { recorded };
  }

  resolveInterruption(sessionId: string, decision: 'continue_unranked' | 'end_session'): void {
    const r = this.row(sessionId);
    const intr = json<Interruption>(r.interruption_json, { reason: 'operator', roundIndex: null, at: this.ctx.clock.nowIso() });
    if (r.status !== 'interrupted') {
      this.ctx.db.prepare("UPDATE sessions SET status = 'interrupted' WHERE id = ?").run(r.id);
    }
    this.ctx.db.prepare('UPDATE sessions SET interruption_json = ? WHERE id = ?').run(JSON.stringify({ ...intr, decision }), r.id);
    if (decision === 'end_session') this.finalise(r.id);
    audit(this.ctx, 'session.interruption_resolved', { type: 'session', id: r.id }, { decision });
  }

  /** Marks a session as interrupted and pending an operator decision (startup recovery). */
  private flagForRecovery(sessionId: string, reason: string): void {
    const r = this.row(sessionId);
    const prior = json<Interruption | null>(r.interruption_json, null);
    const intr: Interruption = prior ?? { reason, roundIndex: null, at: this.ctx.clock.nowIso() };
    this.ctx.db.prepare("UPDATE sessions SET status = 'interrupted', recovery_pending = 1, interruption_json = ? WHERE id = ?")
      .run(JSON.stringify({ ...intr, reason: prior ? `${prior.reason}; ${reason}` : reason }), sessionId);
  }

  /** On startup: unresolved sessions are preserved, flagged interrupted and never auto-replayed. */
  recoverOnStartup(): number {
    const rows = this.ctx.db.prepare("SELECT id FROM sessions WHERE finished_at IS NULL AND status IN ('active','interrupted') AND recovery_pending = 0").all() as { id: string }[];
    this.ctx.db.transaction(() => rows.forEach((r) => this.flagForRecovery(r.id, 'app_terminated')))();
    if (rows.length) this.ctx.log.warn('startup.recovered_sessions', { count: rows.length });
    return rows.length;
  }

  pendingRecovery(): PendingRecovery[] {
    const rows = this.ctx.db.prepare('SELECT * FROM sessions WHERE recovery_pending = 1 ORDER BY started_at').all() as SessionRow[];
    return rows.map((r) => ({
      sessionId: r.id, nickname: r.nickname, totalRounds: r.round_count, startedAt: r.started_at,
      roundsSaved: (this.ctx.db.prepare('SELECT COUNT(*) AS n FROM session_rounds WHERE session_id = ?').get(r.id) as { n: number }).n,
      reason: json<Interruption | null>(r.interruption_json, null)?.reason ?? 'unknown',
    }));
  }

  resolveRecovery(sessionId: string, decision: 'keep_interrupted' | 'mark_abandoned'): void {
    const r = this.row(sessionId);
    if (!r.recovery_pending) return;
    const intr = json<Interruption>(r.interruption_json, { reason: 'unknown', roundIndex: null, at: this.ctx.clock.nowIso() });
    this.ctx.db.transaction(() => {
      this.ctx.db.prepare('UPDATE sessions SET recovery_pending = 0, status = ?, interruption_json = ? WHERE id = ?')
        .run(decision === 'mark_abandoned' ? 'abandoned' : 'interrupted', JSON.stringify({ ...intr, decision }), r.id);
      this.finalise(r.id);
    })();
    audit(this.ctx, 'session.recovery_resolved', { type: 'session', id: r.id }, { decision });
  }

  /** Writes totals computed from persisted rounds. Never trusts renderer-supplied totals. */
  private finalise(sessionId: string): SessionRow {
    const r = this.row(sessionId);
    if (r.finished_at) return r;
    const s = this.frozenSettings(r);
    const rounds = this.rounds(r.id);
    const total = rounds.reduce((a, x) => a + x.round_score, 0);
    const correct = rounds.filter((x) => x.outcome === 'correct').length;
    const time = rounds.reduce((a, x) => a + answerTimeMs(x.outcome, x.response_ms, s.gameplay.answerMs), 0) + (r.round_count - rounds.length) * s.gameplay.answerMs;
    this.ctx.db.prepare('UPDATE sessions SET final_score = ?, correct_count = ?, total_answer_ms = ?, finished_at = ? WHERE id = ?').run(total, correct, time, this.ctx.clock.nowIso(), r.id);
    return this.row(r.id);
  }

  complete(sessionId: string): SessionSummary {
    let r = this.row(sessionId);
    if (!r.finished_at) {
      const count = this.rounds(r.id).length;
      if (count !== r.round_count) throw new AppError('SESSION_INCOMPLETE', `Only ${count} of ${r.round_count} rounds are saved.`);
      this.ctx.db.transaction(() => {
        if (r.status === 'active') this.ctx.db.prepare("UPDATE sessions SET status = 'completed' WHERE id = ?").run(r.id);
        this.finalise(r.id);
      })();
      r = this.row(r.id);
      this.ctx.log.info('session.completed', { sessionId: r.id, score: r.final_score, status: r.status });
    }
    return this.summary(r);
  }

  private summary(r: SessionRow): SessionSummary {
    const s = this.frozenSettings(r);
    return {
      sessionId: r.id, nickname: r.nickname, finalScore: r.final_score ?? 0, correctCount: r.correct_count ?? 0, totalRounds: r.round_count,
      maxScore: maximumScore(r.round_count, { correctAnswerPoints: s.gameplay.correctPoints, maximumSpeedBonus: s.gameplay.maxSpeedBonus }),
      performanceTitle: performanceTitle(s, r.correct_count ?? 0), status: r.status,
    };
  }

  abandon(sessionId: string, reason: string): void {
    const r = this.row(sessionId);
    if (r.finished_at) return;
    this.ctx.db.transaction(() => {
      if (r.status === 'active') this.ctx.db.prepare("UPDATE sessions SET status = 'abandoned', interruption_json = ? WHERE id = ?").run(JSON.stringify({ reason, roundIndex: null, at: this.ctx.clock.nowIso() }), r.id);
      this.finalise(r.id);
    })();
    this.ctx.log.info('session.abandoned', { sessionId, reason });
  }

  // ---------------------------------------------------------------- admin views
  list(filterInput: SessionFilter): SessionListItem[] {
    const f = SessionFilterSchema.parse(filterInput);
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.status !== 'all') { where.push('s.status = ?'); args.push(f.status); }
    if (f.search.trim()) { where.push('(s.nickname LIKE ? ESCAPE \'\\\' OR s.id = ?)'); args.push(`%${f.search.trim().replace(/[\\%_]/g, (m) => `\\${m}`)}%`, f.search.trim()); }
    if (f.from) { where.push('s.started_at >= ?'); args.push(f.from); }
    if (f.to) { where.push('s.started_at <= ?'); args.push(f.to.length <= 10 ? `${f.to}T23:59:59.999Z` : f.to); }
    const rows = this.ctx.db
      .prepare(`SELECT s.* FROM sessions s ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.started_at DESC LIMIT ?`)
      .all(...args, f.limit) as SessionRow[];
    return rows.map((r) => ({
      sessionId: r.id, nickname: r.nickname, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, finalScore: r.final_score,
      correctCount: r.correct_count, roundCount: r.round_count,
    }));
  }

  detail(sessionId: string): SessionDetail {
    const r = this.row(sessionId);
    const saved = new Map(this.rounds(r.id).map((x) => [x.round_index, x]));
    return {
      sessionId: r.id, nickname: r.nickname, status: r.status, startedAt: r.started_at, finishedAt: r.finished_at, finalScore: r.final_score,
      correctCount: r.correct_count, roundCount: r.round_count,
      settings: this.frozenSettings(r), packVersionId: r.pack_version_id, interruption: json(r.interruption_json, null),
      totalAnswerMs: r.total_answer_ms,
      rounds: this.plan(r).map((p) => {
        const x = saved.get(p.roundIndex);
        const texts = new Map(this.content.options(p.questionVersionId).map((o) => [o.id, o.text]));
        const qv = this.ctx.db.prepare('SELECT internal_title, version FROM question_versions WHERE id = ?').get(p.questionVersionId) as { internal_title: string; version: number };
        return {
          roundIndex: p.roundIndex, questionLabel: `${qv.internal_title} (v${qv.version})`, questionVersionId: p.questionVersionId,
          options: p.optionOrder.map((id) => ({ id, text: texts.get(id) ?? '', correct: id === p.correctOptionId })),
          selectedOptionId: x?.selected_option_id ?? null, outcome: x?.outcome ?? null, responseMs: x?.response_ms ?? null,
          basePoints: x?.base_points ?? null, speedBonus: x?.speed_bonus ?? null, roundScore: x?.round_score ?? null,
        };
      }),
    };
  }

  exportCsv(filter: SessionFilter): string {
    const list = this.list({ ...filter, limit: 5000 });
    const rows: unknown[][] = [['session_id', 'nickname', 'status', 'started_at', 'finished_at', 'final_score', 'correct', 'rounds',
      'round', 'question', 'selected_answer', 'correct_answer', 'outcome', 'response_ms', 'base_points', 'speed_bonus', 'round_score']];
    for (const s of list) {
      const d = this.detail(s.sessionId);
      if (d.rounds.length === 0) rows.push([s.sessionId, s.nickname, s.status, s.startedAt, s.finishedAt, s.finalScore, s.correctCount, s.roundCount]);
      for (const rd of d.rounds) {
        rows.push([s.sessionId, s.nickname, s.status, s.startedAt, s.finishedAt, s.finalScore, s.correctCount, s.roundCount,
          rd.roundIndex + 1, rd.questionLabel, rd.options.find((o) => o.id === rd.selectedOptionId)?.text ?? '', rd.options.find((o) => o.correct)?.text ?? '',
          rd.outcome ?? 'not_played', rd.responseMs === null ? '' : Math.round(rd.responseMs), rd.basePoints, rd.speedBonus, rd.roundScore]);
      }
    }
    return toCsv(rows);
  }

  completedCount(): number {
    return (this.ctx.db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE status = 'completed'").get() as { n: number }).n;
  }
}
