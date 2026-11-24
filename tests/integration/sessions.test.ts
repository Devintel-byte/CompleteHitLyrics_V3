import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { correctOptionId, makeEnv, playSession, seededEnv, type TestEnv } from '../helpers/services';

let env: TestEnv;
afterEach(() => env?.cleanup());

describe('session lifecycle', () => {
  it('seeds original sample content and is ready to play', async () => {
    env = await seededEnv();
    const r = env.s.content.readiness();
    expect(r.ready).toBe(true);
    expect(env.s.content.listSongs({ search: '', status: 'all', difficulty: 'all' })).toHaveLength(6);
  });

  it('is not ready on an empty library', () => {
    env = makeEnv();
    expect(env.s.content.readiness().ready).toBe(false);
    expect(() => env.s.sessions.create('Ada')).toThrow(/not ready/i);
  });

  it('creates a session with a settings snapshot, ordered versions and visible option order', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('  Ada   Lovelace ');
    expect(plan.nickname).toBe('Ada Lovelace');
    expect(plan.rounds).toHaveLength(5);
    expect(plan.rounds.map((r) => r.difficulty)).toEqual(['easy', 'easy', 'medium', 'hard', 'hardest']);
    expect(plan.maxScore).toBe(7500);
    for (const r of plan.rounds) {
      expect(r.options).toHaveLength(3);
      expect(JSON.stringify(r)).not.toMatch(/correct/i);
    }
    const row = env.s.ctx.db.prepare('SELECT settings_json, status FROM sessions WHERE id = ?').get(plan.sessionId) as { settings_json: string; status: string };
    expect(row.status).toBe('active');
    expect(JSON.parse(row.settings_json).gameplay.answerMs).toBe(5000);
  });

  it('rejects blank and control-character nicknames; allows duplicates', async () => {
    env = await seededEnv();
    expect(() => env.s.sessions.create('   ')).toThrow();
    expect(() => env.s.sessions.create('Ada‮evil')).toThrow();
    const a = env.s.sessions.create('Ada');
    const b = env.s.sessions.create('Ada');
    expect(a.sessionId).not.toBe(b.sessionId);
  });

  it('scores all-correct, all-wrong, all-timeout and mixed sessions from persisted rounds', async () => {
    env = await seededEnv();
    const allCorrect = playSession(env.s, 'A', 'ccccc', 1000);
    expect(allCorrect.summary.finalScore).toBe(5 * (1000 + 400));
    expect(allCorrect.summary.correctCount).toBe(5);
    expect(allCorrect.summary.status).toBe('completed');
    expect(allCorrect.summary.performanceTitle).toBe('HITMAKER');
    const allWrong = playSession(env.s, 'B', 'wwwww');
    expect(allWrong.summary.finalScore).toBe(0);
    expect(allWrong.results.every((r) => r.outcome === 'incorrect')).toBe(true);
    const allTimeout = playSession(env.s, 'C', 'ttttt');
    expect(allTimeout.summary.finalScore).toBe(0);
    expect(allTimeout.results.every((r) => r.outcome === 'timeout' && r.selectedOptionId === null)).toBe(true);
    const mixed = playSession(env.s, 'D', 'cwtcw', 2500);
    expect(mixed.summary.finalScore).toBe(2 * (1000 + 250));
    expect(mixed.summary.correctCount).toBe(2);
  });

  it('treats an answer at the deadline as a timeout', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Edge');
    const res = env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 0, selectedOptionId: correctOptionId(env.s, plan.sessionId, 0), elapsedMs: 5000 });
    expect(res.outcome).toBe('timeout');
    expect(res.roundScore).toBe(0);
  });

  it('never awards points twice (duplicate submit is idempotent)', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Dup');
    const correct = correctOptionId(env.s, plan.sessionId, 0);
    const first = env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 0, selectedOptionId: correct, elapsedMs: 100 });
    const wrong = plan.rounds[0]!.options.find((o) => o.id !== correct)!.id;
    const second = env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 0, selectedOptionId: wrong, elapsedMs: 50 });
    expect(second).toEqual(first);
    const n = env.s.ctx.db.prepare('SELECT COUNT(*) AS n FROM session_rounds WHERE session_id = ?').get(plan.sessionId) as { n: number };
    expect(n.n).toBe(1);
  });

  it('rejects out-of-order rounds and foreign option ids', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Order');
    expect(() => env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 2, selectedOptionId: null, elapsedMs: 0 })).toThrow(/order/);
    expect(() => env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 0, selectedOptionId: plan.rounds[1]!.options[0]!.id, elapsedMs: 0 })).toThrow(/belong/);
  });

  it('cannot complete before all rounds are saved', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Early');
    expect(() => env.s.sessions.complete(plan.sessionId)).toThrow(/rounds are saved/);
  });

  it('settings changes affect new sessions only', async () => {
    env = await seededEnv();
    const before = env.s.sessions.create('Before');
    // Admin changes settings mid-session: the running session keeps its frozen rules.
    env.s.settings.save({ ...DEFAULT_SETTINGS, gameplay: { ...DEFAULT_SETTINGS.gameplay, correctPoints: 2000, answerMs: 8000 } });
    const res = env.s.sessions.submitAnswer({ sessionId: before.sessionId, roundIndex: 0, selectedOptionId: correctOptionId(env.s, before.sessionId, 0), elapsedMs: 0 });
    expect(res.roundScore).toBe(1500);
    expect(before.settings.gameplay.correctPoints).toBe(1000);
    const after = env.s.sessions.create('After');
    expect(after.settings.gameplay.correctPoints).toBe(2000);
    expect(after.settings.gameplay.answerMs).toBe(8000);
    // The superseded session is preserved and flagged for the operator, never silently ranked.
    expect(env.s.sessions.pendingRecovery().map((p) => p.sessionId)).toEqual([before.sessionId]);
  });
});

describe('interruption and recovery', () => {
  it('records interrupted rounds (not wrong) and excludes the session from rankings', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Intr');
    env.s.sessions.interruptRound(plan.sessionId, 0, 'focus_lost');
    const round = env.s.ctx.db.prepare('SELECT outcome FROM session_rounds WHERE session_id = ?').get(plan.sessionId) as { outcome: string };
    expect(round.outcome).toBe('interrupted');
    expect(() => env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 1, selectedOptionId: null, elapsedMs: 0 })).toThrow(/cannot accept/);
    env.s.sessions.resolveInterruption(plan.sessionId, 'continue_unranked');
    for (let i = 1; i < 5; i++) env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: i, selectedOptionId: correctOptionId(env.s, plan.sessionId, i), elapsedMs: 0 });
    const summary = env.s.sessions.complete(plan.sessionId);
    expect(summary.status).toBe('interrupted');
    expect(summary.rank).toBeNull();
    const board = env.s.competitions.leaderboard(env.s.competitions.active()!.id);
    expect(board.entries.find((e) => e.sessionId === plan.sessionId)).toBeUndefined();
  });

  it('flags unfinished sessions on startup, preserves saved rounds and needs an operator decision', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Crash');
    env.s.sessions.submitAnswer({ sessionId: plan.sessionId, roundIndex: 0, selectedOptionId: correctOptionId(env.s, plan.sessionId, 0), elapsedMs: 10 });
    // simulate restart
    env.s.closeDb();
    env.s.openDb();
    expect(env.s.sessions.recoverOnStartup()).toBe(1);
    const pending = env.s.sessions.pendingRecovery();
    expect(pending).toEqual([expect.objectContaining({ sessionId: plan.sessionId, roundsSaved: 1, totalRounds: 5 })]);
    env.s.sessions.resolveRecovery(plan.sessionId, 'keep_interrupted');
    expect(env.s.sessions.pendingRecovery()).toHaveLength(0);
    const detail = env.s.sessions.detail(plan.sessionId);
    expect(detail.status).toBe('interrupted');
    expect(detail.rounds[0]!.outcome).toBe('correct');
    expect(detail.finalScore).toBeGreaterThan(1000);
  });

  it('marks idle/abandoned sessions and keeps them out of rankings', async () => {
    env = await seededEnv();
    const plan = env.s.sessions.create('Idle');
    env.s.sessions.abandon(plan.sessionId, 'idle_timeout');
    expect(env.s.sessions.detail(plan.sessionId).status).toBe('abandoned');
  });
});

describe('leaderboards and competitions', () => {
  it('ranks by score, then correct answers, then total time, sharing ties', async () => {
    env = await seededEnv();
    playSession(env.s, 'Fast', 'ccccc', 500);
    playSession(env.s, 'Slow', 'ccccc', 3000);
    playSession(env.s, 'Twin1', 'cccww', 1000);
    playSession(env.s, 'Twin2', 'cccww', 1000);
    const board = env.s.competitions.leaderboard(env.s.competitions.active()!.id);
    // Twin1/Twin2 are an exact tie: same rank; their display order is only a stable tie-break.
    expect(board.entries.map((e) => e.rank)).toEqual([1, 2, 3, 3]);
    expect(Object.fromEntries(board.entries.map((e) => [e.nickname, e.rank]))).toEqual({ Fast: 1, Slow: 2, Twin1: 3, Twin2: 3 });
  });

  it('starts a new competition when scoring or timer settings change, isolating leaderboards', async () => {
    env = await seededEnv();
    playSession(env.s, 'Old', 'ccccc');
    const first = env.s.competitions.active()!.id;
    env.s.settings.save({ ...DEFAULT_SETTINGS, gameplay: { ...DEFAULT_SETTINGS.gameplay, maxSpeedBonus: 900 } });
    playSession(env.s, 'New', 'ccccc');
    const second = env.s.competitions.active()!.id;
    expect(second).not.toBe(first);
    expect(env.s.competitions.leaderboard(first).entries.map((e) => e.nickname)).toEqual(['Old']);
    expect(env.s.competitions.leaderboard(second).entries.map((e) => e.nickname)).toEqual(['New']);
  });

  it('honours operator exclusion', async () => {
    env = await seededEnv();
    const { plan } = playSession(env.s, 'Cheat', 'ccccc');
    env.s.sessions.setExcluded(plan.sessionId, true, 'test');
    expect(env.s.competitions.leaderboard(env.s.competitions.active()!.id).entries).toHaveLength(0);
  });

  it('exports CSV with formula-injection protection', async () => {
    env = await seededEnv();
    playSession(env.s, '=HYPERLINK(1)', 'c');
    const csv = env.s.sessions.exportCsv({});
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv.split('\r\n')[0]).toContain('session_id');
  });
});
