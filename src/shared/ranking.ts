export interface RankableEntry {
  sessionId: string;
  nickname: string;
  score: number;
  correctCount: number;
  totalAnswerMs: number;
  startedAt: string;
}

export interface RankedEntry extends RankableEntry {
  rank: number;
}

/**
 * Ranking: higher score, then more correct answers, then lower total answer time.
 * Entries still tied share a rank (1, 1, 3). Start time is used only for stable display order.
 */
export function rankEntries(entries: readonly RankableEntry[]): RankedEntry[] {
  const sorted = [...entries].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
    if (a.totalAnswerMs !== b.totalAnswerMs) return a.totalAnswerMs - b.totalAnswerMs;
    // Display-only ordering for exact ties; does not affect rank.
    if (a.startedAt !== b.startedAt) return a.startedAt < b.startedAt ? -1 : 1;
    return a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0;
  });
  const ranked: RankedEntry[] = [];
  sorted.forEach((entry, index) => {
    const prev = ranked[index - 1];
    const tied =
      prev !== undefined &&
      prev.score === entry.score &&
      prev.correctCount === entry.correctCount &&
      prev.totalAnswerMs === entry.totalAnswerMs;
    ranked.push({ ...entry, rank: tied ? prev.rank : index + 1 });
  });
  return ranked;
}
