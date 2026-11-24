import { describe, expect, it } from 'vitest';
import { computeRoundScore, maximumScore, rankingTimeMs } from '../../src/shared/scoring';
import { rankEntries } from '../../src/shared/ranking';
import { validateNickname } from '../../src/shared/nickname';
import { displaySeconds, remainingFraction, remainingMs, parseTimestamp } from '../../src/shared/timing';
import { csvCell, displayLength, normaliseForComparison } from '../../src/shared/text';
import { EMPTY_DRAFT, validatePack, validateQuestionForPublish, validateTiming, type PackQuestionFacts, type QuestionDraft } from '../../src/shared/content';
import { DEFAULT_SETTINGS, SettingsSchema, mergeSettings, performanceTitle } from '../../src/shared/settings';

const RULES = { answerDurationMs: 5000, correctAnswerPoints: 1000, maximumSpeedBonus: 500 };

describe('scoring', () => {
  it.each([
    [0, 1500], [1, 1500], [2500, 1250], [4999, 1000], [1000, 1400], [2501, 1250], [2510, 1249],
  ])('correct at %ims scores %i', (elapsed, total) => {
    expect(computeRoundScore(RULES, { selectedIsCorrect: true, elapsedMs: elapsed }).roundScore).toBe(total);
  });

  it('records a timeout at or beyond the deadline', () => {
    for (const e of [5000, 5001, 99999]) {
      expect(computeRoundScore(RULES, { selectedIsCorrect: true, elapsedMs: e })).toEqual({ outcome: 'timeout', responseMs: 5000, basePoints: 0, speedBonus: 0, roundScore: 0 });
    }
    expect(computeRoundScore(RULES, { selectedIsCorrect: null, elapsedMs: 10 }).outcome).toBe('timeout');
  });

  it('wrong answers score zero but keep precise response time', () => {
    expect(computeRoundScore(RULES, { selectedIsCorrect: false, elapsedMs: 1234.567 })).toEqual({ outcome: 'incorrect', responseMs: 1234.567, basePoints: 0, speedBonus: 0, roundScore: 0 });
  });

  it('clamps invalid elapsed values', () => {
    expect(computeRoundScore(RULES, { selectedIsCorrect: true, elapsedMs: -50 }).roundScore).toBe(1500);
    expect(computeRoundScore(RULES, { selectedIsCorrect: true, elapsedMs: Number.NaN }).roundScore).toBe(1500);
  });

  it('computes maximum score from settings, never a hardcoded value', () => {
    expect(maximumScore(5, { correctAnswerPoints: 1000, maximumSpeedBonus: 500 })).toBe(7500);
    expect(maximumScore(3, { correctAnswerPoints: 200, maximumSpeedBonus: 50 })).toBe(750);
  });

  it('counts timeouts at full duration for ranking time', () => {
    expect(rankingTimeMs('timeout', 5000, 5000)).toBe(5000);
    expect(rankingTimeMs('interrupted', null, 5000)).toBe(5000);
    expect(rankingTimeMs('incorrect', 1200, 5000)).toBe(1200);
  });
});

describe('ranking', () => {
  const e = (id: string, score: number, correct: number, time: number, at = '2026-01-01') => ({ sessionId: id, nickname: id, score, correctCount: correct, totalAnswerMs: time, startedAt: at });
  it('orders by score, correct count, then time; shares exact ties', () => {
    const r = rankEntries([e('d', 1000, 1, 100), e('a', 3000, 2, 900), e('b', 3000, 3, 900), e('c', 3000, 2, 500), e('c2', 3000, 2, 500, '2025-01-01')]);
    expect(r.map((x) => [x.sessionId, x.rank])).toEqual([['b', 1], ['c2', 2], ['c', 2], ['a', 4], ['d', 5]]);
  });
  it('start time does not change rank', () => {
    const r = rankEntries([e('late', 10, 1, 10, '2026-12-31'), e('early', 10, 1, 10, '2020-01-01')]);
    expect(r.every((x) => x.rank === 1)).toBe(true);
  });
});

describe('nickname', () => {
  it('trims and collapses whitespace', () => expect(validateNickname('  Ada   L  ', 16)).toEqual({ ok: true, value: 'Ada L' }));
  it('rejects blank', () => expect(validateNickname('   ', 16)).toEqual({ ok: false, reason: 'blank' }));
  it('rejects control and bidi characters', () => {
    expect(validateNickname('Ada\u0007', 16).ok).toBe(false);
    expect(validateNickname('Ada‮eve', 16).ok).toBe(false);
    expect(validateNickname('A​da', 16).ok).toBe(false);
  });
  it('enforces displayed length using grapheme clusters', () => {
    expect(validateNickname('🇳🇬🇳🇬🇳🇬🇳🇬', 4).ok).toBe(true);
    expect(validateNickname('🇳🇬🇳🇬🇳🇬🇳🇬🇳🇬', 4)).toEqual({ ok: false, reason: 'too_long' });
    expect(validateNickname('Chídìnmà', 8).ok).toBe(true);
    expect(displayLength('é')).toBe(1);
  });
  it('allows HTML-like text (it is rendered as text, never HTML)', () => expect(validateNickname('<b>x</b>', 16).ok).toBe(true));
});

describe('timing display', () => {
  it('derives display from the deadline', () => {
    expect(remainingMs(10000, 7000)).toBe(3000);
    expect(remainingMs(10000, 12000)).toBe(0);
    expect([5000, 4001, 4000, 1, 0].map(displaySeconds)).toEqual([5, 5, 4, 1, 0]);
    expect(remainingFraction(2500, 5000)).toBe(0.5);
  });
  it('parses timestamps', () => {
    expect(parseTimestamp('1:02.5')).toBe(62500);
    expect(parseTimestamp('9.25')).toBe(9250);
    expect(parseTimestamp('1:75')).toBeNull();
    expect(parseTimestamp('abc')).toBeNull();
  });
});

describe('question validation', () => {
  const audio: { exists: boolean; readable: boolean; durationMs: number | null } = { exists: true, readable: true, durationMs: 10000 };
  const good: QuestionDraft = { ...EMPTY_DRAFT, internalTitle: 'T', songTitle: 'S', artist: 'A', audioAssetId: '00000000-0000-4000-8000-000000000001', listeningStartMs: 0, cutMs: 5000, revealEndMs: 8000, answers: ['a b', 'c', 'd'] as [string, string, string], correctIndex: 0 };
  const errs = (d = good, a: typeof audio | null = audio) => validateQuestionForPublish(d, a).filter((i) => i.severity === 'error').map((i) => i.field);
  it('accepts valid content', () => expect(errs()).toEqual([]));
  it('enforces timing order and audio length', () => {
    expect(validateTiming({ listeningStartMs: 5000, cutMs: 5000, revealEndMs: 6000 }, 10000).map((i) => i.field)).toContain('cutMs');
    expect(validateTiming({ listeningStartMs: 0, cutMs: 6000, revealEndMs: 6000 }, 10000).map((i) => i.field)).toContain('revealEndMs');
    expect(validateTiming({ listeningStartMs: 0, cutMs: 5000, revealEndMs: 10001 }, 10000).some((i) => /beyond/.test(i.message))).toBe(true);
    expect(validateTiming({ listeningStartMs: -1, cutMs: 5000, revealEndMs: 6000 }, 10000).some((i) => i.field === 'listeningStartMs')).toBe(true);
  });
  it('detects normalised duplicates', () => {
    expect(normaliseForComparison('  Hello,  WORLD! ')).toBe('hello world');
    expect(errs({ ...good, answers: ['Hello world', 'hello, world!', 'x'] })).toContain('answers.1');
  });
  it('requires audio, metadata, all answers and a correct choice', () => {
    expect(errs(good, null)).toContain('audioAssetId');
    expect(errs(good, { exists: false, readable: false, durationMs: null })).toContain('audioAssetId');
    expect(errs({ ...good, answers: ['a', ' ', 'c'] })).toContain('answers.1');
    expect(errs({ ...good, correctIndex: null })).toContain('correctIndex');
    expect(errs({ ...good, songTitle: '' })).toContain('songTitle');
  });
  it('flags answers that may not fit on two lines', () => {
    const long = 'x'.repeat(50);
    const issues = validateQuestionForPublish({ ...good, answers: [long, 'b', 'c'] }, audio);
    expect(issues.find((i) => i.field === 'answers.0')?.severity).toBe('warning');
    expect(errs({ ...good, answers: ['y'.repeat(61), 'b', 'c'] })).toContain('answers.0');
  });
});

describe('pack validation', () => {
  const facts = (id: string, over: Partial<PackQuestionFacts> = {}): PackQuestionFacts => ({ id, status: 'published', difficulty: 'easy', songId: `s-${id}`, label: id, publishIssues: [], ...over });
  const lookup = (id: string) => ({ a: facts('a'), b: facts('b'), c: facts('c', { status: 'draft' }), d: facts('d', { songId: 's-a' }), e: facts('e', { publishIssues: [{ field: 'x', message: 'm', severity: 'error' }] }) } as Record<string, PackQuestionFacts>)[id];
  const slot = (q: string | null) => ({ questionVersionId: q, warmupText: '', difficulty: 'easy' as const, revealMetadata: 'show' as const });
  it('requires the configured number of rounds', () => {
    expect(validatePack([slot('a'), slot('b')], 2, lookup).filter((i) => i.severity === 'error')).toEqual([]);
    expect(validatePack([slot('a')], 2, lookup).some((i) => i.field === 'rounds')).toBe(true);
  });
  it('rejects empty slots, drafts, invalid content and repeated songs', () => {
    const issues = validatePack([slot(null), slot('c'), slot('e'), slot('a'), slot('d')], 5, lookup).filter((i) => i.severity === 'error').map((i) => i.message);
    expect(issues.join('|')).toMatch(/no song/);
    expect(issues.join('|')).toMatch(/not a published/);
    expect(issues.join('|')).toMatch(/invalid content/);
    expect(issues.join('|')).toMatch(/repeats/);
  });
});

describe('settings', () => {
  it('defaults match the specification', () => {
    const g = DEFAULT_SETTINGS.gameplay;
    expect([g.songsPerSession, g.warmupMs, g.countdownFrom, g.answerMs, g.correctPoints, g.maxSpeedBonus, g.resultsResetMs, g.nicknameMaxLength]).toEqual([5, 2000, 3, 5000, 1000, 500, 20000, 16]);
    expect(DEFAULT_SETTINGS.confetti.enabled).toBe(true);
    expect(SettingsSchema.safeParse(DEFAULT_SETTINGS).success).toBe(true);
  });
  it('rejects out-of-bounds values', () => {
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, gameplay: { ...DEFAULT_SETTINGS.gameplay, answerMs: 100 } }).success).toBe(false);
    // Colours live on the theme now, and must still be hex.
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, theme: { ...DEFAULT_SETTINGS.theme, colors: { ...DEFAULT_SETTINGS.theme.colors, primary: 'red' } } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, theme: { ...DEFAULT_SETTINGS.theme, fontScale: 3 } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, captions: { ...DEFAULT_SETTINGS.captions, fontScale: 99 } }).success).toBe(false);
    expect(SettingsSchema.safeParse({ ...DEFAULT_SETTINGS, screens: { ...DEFAULT_SETTINGS.screens, leaderboard: { ...DEFAULT_SETTINGS.screens.leaderboard, size: 999 } } }).success).toBe(false);
  });
  it('merges partial stored settings over defaults without prototype pollution', () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, JSON.parse('{"gameplay":{"answerMs":7000},"__proto__":{"x":1}}')) as typeof DEFAULT_SETTINGS;
    expect(merged.gameplay.answerMs).toBe(7000);
    expect(merged.gameplay.correctPoints).toBe(1000);
    expect(({} as Record<string, unknown>)['x']).toBeUndefined();
  });
  it('derives performance titles from thresholds', () => {
    expect(performanceTitle(DEFAULT_SETTINGS, 5)).toBe('HITMAKER');
    expect(performanceTitle(DEFAULT_SETTINGS, 3)).toBe('ON BEAT');
    expect(performanceTitle(DEFAULT_SETTINGS, 0)).toBeNull();
    expect(performanceTitle({ ...DEFAULT_SETTINGS, display: { ...DEFAULT_SETTINGS.display, performanceTitlesEnabled: false } }, 5)).toBeNull();
  });
});

describe('csv safety', () => {
  it('neutralises spreadsheet formulas and quotes', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell(null)).toBe('');
  });
});
