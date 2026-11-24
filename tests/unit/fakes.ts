import { vi } from 'vitest';
import { computeRoundScore } from '../../src/shared/scoring';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { AnswerResult, BootInfo, SessionPlan } from '../../src/shared/ipc';
import { AudioAssetError, type AudioEngineLike, type SegmentHandle } from '../../src/renderer/src/game/audio-engine';
import type { GameApi, GameDeps } from '../../src/renderer/src/game/machine';
import { ApiError } from '../../src/renderer/src/lib/api';

export const OPT = (r: number, i: number) => `00000000-0000-4000-8000-${String(r * 10 + i).padStart(12, '0')}`;
export const CORRECT_INDEX = [0, 1, 2, 0, 1];

export function makePlan(rounds = 5, settings = DEFAULT_SETTINGS): SessionPlan {
  return {
    sessionId: '11111111-1111-4111-8111-111111111111', nickname: 'Tester', settings, ranked: true,
    maxScore: rounds * (settings.gameplay.correctPoints + settings.gameplay.maxSpeedBonus),
    rounds: Array.from({ length: rounds }, (_, r) => ({
      roundIndex: r, questionVersionId: `q${r}`, audioUrl: `cth-media://asset/a${r}`, listeningStartMs: 1000, cutMs: 4000, revealEndMs: 6000,
      warmupText: `warm ${r}`, difficulty: 'easy' as const, options: [0, 1, 2].map((i) => ({ id: OPT(r, i), text: `answer ${r}-${i}` })), reveal: { songTitle: 'S', artist: 'A' },
      captions: null,
    })),
  };
}

export function makeBoot(over: Partial<BootInfo> = {}): BootInfo {
  return {
    appVersion: 't', settings: DEFAULT_SETTINGS, branding: { logoUrl: null, backgroundUrl: null },
    ready: true, notReadyReasons: [], pendingRecovery: [], roundCount: 5, maxScore: 7500, ...over,
  };
}

export class FakeAudio implements AudioEngineLike {
  state = 'running';
  segments: { url: string; startMs: number; endMs: number; stopped: boolean }[] = [];
  cues: string[] = [];
  failLoad = false;
  private listeners = new Set<(r: string) => void>();
  unlock() {}
  async ensureRunning() { if (this.state !== 'running') throw new Error('no audio'); }
  async load(url: string): Promise<AudioBuffer> {
    if (this.failLoad) throw new AudioAssetError(`missing ${url}`);
    return {} as AudioBuffer;
  }
  preload() {}
  playSegment(url: string, startMs: number, endMs: number, onEnded: () => void): SegmentHandle {
    const seg = { url, startMs, endMs, stopped: false };
    this.segments.push(seg);
    const t = setTimeout(() => !seg.stopped && onEnded(), endMs - startMs);
    return { endsAt: 0, stop: () => { seg.stopped = true; clearTimeout(t); } };
  }
  playCue(kind: string) { this.cues.push(kind); }
  setVolumes() {}
  onInterrupted(cb: (r: string) => void) { this.listeners.add(cb); return () => this.listeners.delete(cb); }
  interrupt(reason: string) { for (const l of this.listeners) l(reason); }
  stopAll() { for (const s of this.segments) s.stopped = true; }
}

/** In-memory API mirroring the main-process rules closely enough to test the controller. */
export function makeApi(plan = makePlan(), boot = makeBoot()) {
  const saved = new Map<number, AnswerResult>();
  const calls: { submit: number; interrupt: number[]; abandon: string[] } = { submit: 0, interrupt: [], abandon: [] };
  let failSubmits = 0;
  const api: GameApi = {
    boot: vi.fn(async () => boot),
    createSession: vi.fn(async (nickname: string) => {
      if (!nickname.trim()) throw new ApiError('NICKNAME', 'Enter a name');
      return { ...plan, nickname };
    }),
    submitAnswer: vi.fn(async (p) => {
      calls.submit++;
      if (failSubmits > 0) { failSubmits--; throw new ApiError('WRITE_FAILED', 'disk'); }
      const existing = saved.get(p.roundIndex);
      if (existing) return existing;
      const correctId = OPT(p.roundIndex, CORRECT_INDEX[p.roundIndex]!);
      const s = computeRoundScore({ answerDurationMs: plan.settings.gameplay.answerMs, correctAnswerPoints: 1000, maximumSpeedBonus: 500 },
        { selectedIsCorrect: p.selectedOptionId === null ? null : p.selectedOptionId === correctId, elapsedMs: p.elapsedMs });
      const total = [...saved.values()].reduce((a, r) => a + r.roundScore, 0) + s.roundScore;
      const r: AnswerResult = { roundIndex: p.roundIndex, outcome: s.outcome, correctOptionId: correctId, selectedOptionId: s.outcome === 'timeout' ? null : p.selectedOptionId,
        basePoints: s.basePoints, speedBonus: s.speedBonus, roundScore: s.roundScore, totalScore: total, responseMs: s.responseMs };
      saved.set(p.roundIndex, r);
      return r;
    }),
    confirmRound: vi.fn(async (_id, idx) => { if (!saved.has(idx)) throw new ApiError('ROUND_NOT_SAVED', 'not saved'); return { saved: true }; }),
    interruptRound: vi.fn(async (_id, idx) => { calls.interrupt.push(idx); if (!saved.has(idx)) saved.set(idx, { roundIndex: idx, outcome: 'interrupted', correctOptionId: '', selectedOptionId: null, basePoints: 0, speedBonus: 0, roundScore: 0, totalScore: 0, responseMs: 0 }); return { recorded: true }; }),
    completeSession: vi.fn(async (id) => {
      const rs = [...saved.values()];
      return { sessionId: id, nickname: 'Tester', finalScore: rs.reduce((a, r) => a + r.roundScore, 0), correctCount: rs.filter((r) => r.outcome === 'correct').length,
        totalRounds: plan.rounds.length, maxScore: plan.maxScore, performanceTitle: null, status: 'completed' as const, rank: 1 };
    }),
    abandonSession: vi.fn(async (_id, reason) => { calls.abandon.push(reason); return { done: true }; }),
    leaderboard: vi.fn(async () => ({ competitionName: 'C', entries: [] })),
    log: vi.fn(),
  };
  return { api, saved, calls, failNextSubmits: (n: number) => { failSubmits = n; } };
}

export function makeDeps(
  audio = new FakeAudio(),
  apiBundle = makeApi(),
  /** Flip to true to simulate the booth window being minimised. */
  hidden = { value: false },
): { deps: GameDeps; audio: FakeAudio; apiBundle: ReturnType<typeof makeApi>; hidden: { value: boolean } } {
  return { deps: { api: apiBundle.api, audio, now: () => performance.now(), isHidden: () => hidden.value }, audio, apiBundle, hidden };
}
