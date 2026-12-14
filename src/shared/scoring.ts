/**
 * Pure scoring rules. No I/O, no clocks, no randomness.
 * The main process is the authority; the renderer never supplies points.
 */

export type RoundOutcome = 'correct' | 'incorrect' | 'timeout' | 'interrupted';

export interface ScoringRules {
  answerDurationMs: number;
  correctAnswerPoints: number;
  maximumSpeedBonus: number;
}

export interface RoundScoreInput {
  /** null = no answer selected (timer expired). */
  selectedIsCorrect: boolean | null;
  /** Monotonic milliseconds between options becoming interactive and the answer. */
  elapsedMs: number;
}

export interface RoundScore {
  outcome: Exclude<RoundOutcome, 'interrupted'>;
  /** Precise response time. Timeouts are recorded at the full answer duration. */
  responseMs: number;
  basePoints: number;
  speedBonus: number;
  roundScore: number;
}

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function sanitiseElapsed(elapsedMs: number): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return 0;
  return elapsedMs;
}

/**
 * remainingRatio = clamp((answerDurationMs - elapsedMs) / answerDurationMs, 0, 1)
 * speedBonus     = round(maximumSpeedBonus * remainingRatio)
 * roundScore     = correctAnswerPoints + speedBonus
 * An answer is accepted only when elapsedMs < answerDurationMs; at or beyond the deadline it is a timeout.
 */
export function computeRoundScore(rules: ScoringRules, input: RoundScoreInput): RoundScore {
  const duration = Math.max(1, rules.answerDurationMs);
  const elapsed = sanitiseElapsed(input.elapsedMs);

  if (input.selectedIsCorrect === null || elapsed >= duration) {
    return { outcome: 'timeout', responseMs: duration, basePoints: 0, speedBonus: 0, roundScore: 0 };
  }
  if (!input.selectedIsCorrect) {
    return { outcome: 'incorrect', responseMs: elapsed, basePoints: 0, speedBonus: 0, roundScore: 0 };
  }
  const remainingRatio = clamp((duration - elapsed) / duration, 0, 1);
  const basePoints = Math.max(0, Math.round(rules.correctAnswerPoints));
  const speedBonus = clamp(Math.round(Math.max(0, rules.maximumSpeedBonus) * remainingRatio), 0, Math.max(0, rules.maximumSpeedBonus));
  return { outcome: 'correct', responseMs: elapsed, basePoints, speedBonus, roundScore: basePoints + speedBonus };
}

export function maximumScore(roundCount: number, rules: Pick<ScoringRules, 'correctAnswerPoints' | 'maximumSpeedBonus'>): number {
  return Math.max(0, roundCount) * (Math.max(0, rules.correctAnswerPoints) + Math.max(0, rules.maximumSpeedBonus));
}

/** A round's answering time for the session total: timeouts and interruptions count at the full duration. */
export function answerTimeMs(outcome: RoundOutcome, responseMs: number | null, answerDurationMs: number): number {
  if (outcome === 'timeout' || outcome === 'interrupted' || responseMs === null) return answerDurationMs;
  return clamp(responseMs, 0, answerDurationMs);
}
