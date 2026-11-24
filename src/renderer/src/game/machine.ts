/**
 * Gameplay controller as an explicit finite state machine (XState v5).
 * Business rules live here and in @shared; React only renders the current state and forwards input.
 * Every timer, audio node and callback is owned by a state and cancelled when that state exits.
 */
import { assign, fromCallback, fromPromise, setup, type ActorRefFrom } from 'xstate';
import type { AnswerResult, BootInfo, LeaderboardView, SessionPlan, SessionSummary } from '@shared/ipc';
import type { AudioEngineLike } from './audio-engine';
import { AudioUnavailableError } from './audio-engine';
import { errorCode, errorMessage } from '../lib/api';

export interface GameApi {
  boot(): Promise<BootInfo>;
  createSession(nickname: string): Promise<SessionPlan>;
  submitAnswer(p: { sessionId: string; roundIndex: number; selectedOptionId: string | null; elapsedMs: number }): Promise<AnswerResult>;
  confirmRound(sessionId: string, roundIndex: number): Promise<unknown>;
  interruptRound(sessionId: string, roundIndex: number, reason: string): Promise<unknown>;
  completeSession(sessionId: string): Promise<SessionSummary>;
  abandonSession(sessionId: string, reason: string): Promise<unknown>;
  leaderboard(): Promise<LeaderboardView>;
  log(level: 'info' | 'warn' | 'error', message: string): void;
}

export interface GameDeps {
  api: GameApi;
  audio: AudioEngineLike;
  /** Monotonic clock (performance.now). Never Date.now for scoring. */
  now(): number;
  /**
   * True when the booth window is minimised or otherwise not on screen. Idle timers stop counting
   * while this is true: nobody can walk away from a screen they cannot see, so timing out would
   * only throw away a session the operator still wants.
   */
  isHidden(): boolean;
}

export type RetryTarget = 'boot' | 'name' | 'instructions' | 'prepare' | 'warmup' | 'submit' | 'saving' | 'complete';
export type OperatorReason = 'interruption' | 'recovery' | 'not_ready' | 'admin';

export interface GameContext {
  boot: BootInfo | null;
  nickname: string;
  nicknameError: string | null;
  plan: SessionPlan | null;
  roundIndex: number;
  roundToken: number;
  countdown: number;
  shownAt: number | null;
  pendingAnswer: { selectedOptionId: string | null; elapsedMs: number } | null;
  lastResult: AnswerResult | null;
  results: AnswerResult[];
  totalScore: number;
  summary: SessionSummary | null;
  leaderboard: LeaderboardView | null;
  leaderboardReturn: 'ATTRACT' | 'RESULTS';
  error: { kind: 'audio' | 'asset' | 'save' | 'session' | 'boot'; message: string; retry: RetryTarget } | null;
  operator: { reason: OperatorReason; detail: string; roundInterrupted: boolean } | null;
  currentRoundRecorded: boolean;
  celebrate: number;
}

export type GameEvent =
  | { type: 'PLAY' }
  | { type: 'BACK' }
  | { type: 'SUBMIT_NAME'; nickname: string }
  | { type: 'GO' }
  | { type: 'OPTIONS_SHOWN'; at: number }
  | { type: 'ANSWER'; optionId: string; at: number }
  | { type: 'LISTEN_END'; token: number }
  | { type: 'REVEAL_END'; token: number }
  | { type: 'AUDIO_FAILED'; token: number; reason: string }
  | { type: 'NEXT_PLAYER' }
  | { type: 'SHOW_LEADERBOARD' }
  | { type: 'ACTIVITY' }
  | { type: 'RETRY' }
  | { type: 'END' }
  | { type: 'INTERRUPTED'; reason: string }
  | { type: 'ADMIN_REQUESTED' }
  | { type: 'OPERATOR_DONE'; decision: 'resolved' | 'continue_unranked' | 'end_session' | 'open_admin' | 'cancel' }
  | { type: 'CONTENT_CHANGED' }
  | { type: 'RECHECK' };

const emptySession = {
  nickname: '', nicknameError: null, plan: null, roundIndex: 0, countdown: 0, shownAt: null, pendingAnswer: null, lastResult: null, results: [],
  totalScore: 0, summary: null, error: null, operator: null, currentRoundRecorded: false,
} satisfies Partial<GameContext>;

const round = (c: GameContext) => c.plan!.rounds[c.roundIndex]!;
const gp = (c: GameContext) => (c.plan ?? null)?.settings.gameplay ?? c.boot!.settings.gameplay;

export function createGameMachine(deps: GameDeps) {
  const { api, audio } = deps;

  return setup({
    types: { context: {} as GameContext, events: {} as GameEvent },
    actors: {
      boot: fromPromise(() => api.boot()),
      createSession: fromPromise(({ input }: { input: { nickname: string } }) => api.createSession(input.nickname)),
      prepare: fromPromise(async ({ input }: { input: { url: string } }) => {
        await audio.ensureRunning();
        await audio.load(input.url);
      }),
      prepareRound: fromPromise(async ({ input }: { input: { url: string; nextUrl: string | null; warmupMs: number } }) => {
        if (input.nextUrl) audio.preload(input.nextUrl);
        // Loading happens during warm-up; it can never eat into listening or answer time.
        await Promise.all([audio.ensureRunning().then(() => audio.load(input.url)), new Promise((r) => setTimeout(r, input.warmupMs))]);
      }),
      playSegment: fromCallback<GameEvent, { url: string; startMs: number; endMs: number; token: number; doneType: 'LISTEN_END' | 'REVEAL_END' }>(({ sendBack, input }) => {
        const handle = audio.playSegment(
          input.url, input.startMs, input.endMs,
          () => sendBack({ type: input.doneType, token: input.token } as GameEvent),
          (e) => sendBack({ type: 'AUDIO_FAILED', token: input.token, reason: e.message }),
        );
        const off = audio.onInterrupted((reason) => sendBack({ type: 'AUDIO_FAILED', token: input.token, reason }));
        return () => {
          off();
          handle.stop();
        };
      }),
      submit: fromPromise(({ input }: { input: { sessionId: string; roundIndex: number; selectedOptionId: string | null; elapsedMs: number } }) => api.submitAnswer(input)),
      confirm: fromPromise(({ input }: { input: { sessionId: string; roundIndex: number } }) => api.confirmRound(input.sessionId, input.roundIndex)),
      complete: fromPromise(({ input }: { input: { sessionId: string } }) => api.completeSession(input.sessionId)),
      interrupt: fromPromise(({ input }: { input: { sessionId: string; roundIndex: number; reason: string } }) => api.interruptRound(input.sessionId, input.roundIndex, input.reason)),
      leaderboard: fromPromise(() => api.leaderboard()),
    },
    delays: {
      IDLE: ({ context }) => context.boot?.settings.gameplay.idleTimeoutMs ?? 60000,
      COUNTDOWN_STEP: ({ context }) => gp(context).countdownStepMs,
      ANSWER_WINDOW: ({ context }) => gp(context).answerMs,
      FEEDBACK_HOLD: ({ context }) => gp(context).feedbackMs,
      RESULTS_RESET: ({ context }) => gp(context).resultsResetMs,
      PRESENT_FALLBACK: 1000,
    },
    guards: {
      hasRecovery: ({ event }) => ((event as unknown as { output: BootInfo }).output?.pendingRecovery.length ?? 0) > 0,
      notReady: ({ event }) => !(event as unknown as { output: BootInfo }).output?.ready,
      countdownContinues: ({ context }) => context.countdown > 1,
      isCurrentToken: ({ context, event }) => 'token' in event && event.token === context.roundToken,
      moreRounds: ({ context }) => context.roundIndex + 1 < (context.plan?.rounds.length ?? 0),
      nicknameRejected: ({ event }) => errorCode((event as { error?: unknown }).error) === 'NICKNAME',
      notReadyError: ({ event }) => errorCode((event as { error?: unknown }).error) === 'NOT_READY',
      leaderboardVisible: ({ context }) => !!context.boot?.settings.display.leaderboardVisible,
      returnToResults: ({ context }) => context.leaderboardReturn === 'RESULTS' && !!context.summary,
      retryIs: ({ context }, params: { target: RetryTarget }) => context.error?.retry === params.target,
      operatorReasonIs: ({ context }, params: { reason: OperatorReason }) => context.operator?.reason === params.reason,
      decisionIs: ({ event }, params: { decision: string }) => event.type === 'OPERATOR_DONE' && event.decision === params.decision,
      roundRecorded: ({ context }) => context.currentRoundRecorded,
      inSession: ({ context }) => !!context.plan && !context.summary,
      screenHidden: () => deps.isHidden(),
    },
    actions: {
      resetSession: assign(() => ({ ...emptySession, results: [] })),
      stopAudio: () => audio.stopAll(),
      abandon: ({ context }, params: { reason: string }) => {
        if (context.plan && !context.summary) {
          const id = context.plan.sessionId;
          api.abandonSession(id, params.reason).catch((e) => api.log('error', `abandon failed: ${errorMessage(e)}`));
        }
      },
      endAfterError: ({ context }) => {
        if (!context.plan || context.summary) return;
        const { sessionId } = context.plan;
        const idx = context.roundIndex;
        const recorded = context.currentRoundRecorded;
        (async () => {
          if (!recorded) await api.interruptRound(sessionId, idx, `error_${context.error?.kind ?? 'unknown'}`);
          else await api.interruptRound(sessionId, idx + 1, `error_${context.error?.kind ?? 'unknown'}`);
          await api.abandonSession(sessionId, 'ended_after_error');
        })().catch((e) => api.log('error', `end after error failed: ${errorMessage(e)}`));
      },
      startRound: assign(({ context }) => ({
        roundToken: context.roundToken + 1, shownAt: null, pendingAnswer: null, lastResult: null, currentRoundRecorded: false,
      })),
      setCountdown: assign(({ context }) => ({ countdown: gp(context).countdownFrom })),
      decCountdown: assign(({ context }) => ({ countdown: context.countdown - 1 })),
      cueTick: ({ context }) => context.plan?.settings.audio.countdownSounds && audio.playCue('tick'),
      cueOutcome: ({ context }) => {
        const r = context.lastResult;
        if (!r) return;
        audio.playCue(r.outcome === 'correct' ? 'correct' : 'incorrect');
        if (r.outcome === 'correct' && context.plan?.settings.confetti.enabled && context.plan.settings.confetti.sound) audio.playCue('pop');
      },
      timeoutAnswer: assign(({ context }) => ({ pendingAnswer: { selectedOptionId: null, elapsedMs: gp(context).answerMs } })),
      fail: assign((_, params: { kind: NonNullable<GameContext['error']>['kind']; retry: RetryTarget; error: unknown }) => ({
        error: { kind: params.kind, retry: params.retry, message: errorMessage(params.error) },
      })),
      log: (_, params: { level: 'info' | 'warn' | 'error'; message: string }) => api.log(params.level, params.message),
    },
  }).createMachine({
    id: 'game',
    initial: 'BOOTING',
    context: { ...emptySession, boot: null, roundToken: 0, leaderboard: null, leaderboardReturn: 'ATTRACT', celebrate: 0 },
    on: {
      // Admin while not in a timed round: show the operator gate (the main process never opens admin over a session).
      ADMIN_REQUESTED: {
        target: '.OPERATOR_REQUIRED',
        actions: ['stopAudio', assign(({ context }) => ({ operator: { reason: 'admin' as const, detail: '', roundInterrupted: false }, error: context.error }))],
      },
    },
    states: {
      BOOTING: {
        entry: 'resetSession',
        invoke: {
          src: 'boot',
          onDone: [
            { guard: 'hasRecovery', target: 'OPERATOR_REQUIRED', actions: assign(({ event }) => ({ boot: event.output, operator: { reason: 'recovery' as const, detail: '', roundInterrupted: false } })) },
            { guard: 'notReady', target: 'OPERATOR_REQUIRED', actions: assign(({ event }) => ({ boot: event.output, operator: { reason: 'not_ready' as const, detail: event.output.notReadyReasons.join('\n'), roundInterrupted: false } })) },
            { target: 'ATTRACT', actions: assign(({ event }) => ({ boot: event.output })) },
          ],
          onError: { target: 'RECOVERABLE_ERROR', actions: { type: 'fail', params: ({ event }) => ({ kind: 'boot' as const, retry: 'boot' as const, error: event.error }) } },
        },
      },

      ATTRACT: {
        entry: ['resetSession', 'stopAudio'],
        on: {
          PLAY: 'NAME_ENTRY',
          SHOW_LEADERBOARD: { guard: 'leaderboardVisible', target: 'LEADERBOARD', actions: assign({ leaderboardReturn: 'ATTRACT' }) },
          CONTENT_CHANGED: 'BOOTING',
        },
      },

      NAME_ENTRY: {
        initial: 'editing',
        states: {
          editing: {
            after: {
              IDLE: [
                { guard: 'screenHidden', target: 'editing', reenter: true },
                { target: '#game.ATTRACT' },
              ],
            },
            on: {
              ACTIVITY: { target: 'editing', reenter: true },
              BACK: '#game.ATTRACT',
              SUBMIT_NAME: { target: 'creating', actions: assign(({ event }) => ({ nickname: event.nickname, nicknameError: null })) },
            },
          },
          creating: {
            invoke: {
              src: 'createSession',
              input: ({ context }) => ({ nickname: context.nickname }),
              onDone: { target: '#game.INSTRUCTIONS', actions: assign(({ event }) => ({ plan: event.output })) },
              onError: [
                { guard: 'nicknameRejected', target: 'editing', actions: assign(({ event }) => ({ nicknameError: errorMessage(event.error) })) },
                { guard: 'notReadyError', target: '#game.BOOTING' },
                { target: '#game.RECOVERABLE_ERROR', actions: { type: 'fail', params: ({ event }) => ({ kind: 'session' as const, retry: 'name' as const, error: event.error }) } },
              ],
            },
          },
        },
      },

      INSTRUCTIONS: {
        after: {
          IDLE: [
            { guard: 'screenHidden', target: 'INSTRUCTIONS', reenter: true },
            { target: 'ATTRACT', actions: { type: 'abandon', params: { reason: 'idle_timeout' } } },
          ],
        },
        on: {
          ACTIVITY: { target: 'INSTRUCTIONS', reenter: true },
          GO: 'SESSION_PREPARING',
          BACK: { target: 'ATTRACT', actions: { type: 'abandon', params: { reason: 'player_back' } } },
        },
      },

      SESSION_PREPARING: {
        invoke: {
          src: 'prepare',
          input: ({ context }) => ({ url: context.plan!.rounds[0]!.audioUrl }),
          onDone: { target: 'ROUND_WARMUP', actions: assign({ roundIndex: 0 }) },
          onError: {
            target: 'RECOVERABLE_ERROR',
            actions: [
              { type: 'fail', params: ({ event }) => ({ kind: event.error instanceof AudioUnavailableError ? ('audio' as const) : ('asset' as const), retry: event.error instanceof AudioUnavailableError ? ('instructions' as const) : ('prepare' as const), error: event.error }) },
              { type: 'log', params: ({ event }) => ({ level: 'error' as const, message: `prepare failed: ${errorMessage(event.error)}` }) },
            ],
          },
        },
      },

      ROUND_WARMUP: {
        entry: 'startRound',
        invoke: {
          src: 'prepareRound',
          input: ({ context }) => ({
            url: round(context).audioUrl,
            nextUrl: context.plan!.rounds[context.roundIndex + 1]?.audioUrl ?? null,
            warmupMs: gp(context).warmupMs,
          }),
          onDone: { target: 'ROUND_COUNTDOWN', actions: 'setCountdown' },
          onError: {
            target: 'RECOVERABLE_ERROR',
            actions: [
              { type: 'fail', params: ({ event }) => ({ kind: event.error instanceof AudioUnavailableError ? ('audio' as const) : ('asset' as const), retry: 'warmup' as const, error: event.error }) },
              { type: 'log', params: ({ event }) => ({ level: 'error' as const, message: `round audio failed: ${errorMessage(event.error)}` }) },
            ],
          },
        },
      },

      ROUND_COUNTDOWN: {
        entry: 'cueTick',
        after: {
          COUNTDOWN_STEP: [
            { guard: 'countdownContinues', target: 'ROUND_COUNTDOWN', reenter: true, actions: 'decCountdown' },
            { target: 'LISTENING' },
          ],
        },
        on: {
          // Nothing has been heard yet, so the round simply restarts from warm-up.
          INTERRUPTED: 'ROUND_WARMUP',
        },
      },

      LISTENING: {
        invoke: {
          src: 'playSegment',
          input: ({ context }) => ({ url: round(context).audioUrl, startMs: round(context).listeningStartMs, endMs: round(context).cutMs, token: context.roundToken, doneType: 'LISTEN_END' as const }),
        },
        on: {
          LISTEN_END: { guard: 'isCurrentToken', target: 'ANSWERING' },
          AUDIO_FAILED: { guard: 'isCurrentToken', target: 'OPERATOR_REQUIRED', actions: assign(({ event }) => ({ operator: { reason: 'interruption' as const, detail: `Audio problem: ${event.type === 'AUDIO_FAILED' ? event.reason : ''}`, roundInterrupted: true } })) },
          INTERRUPTED: { target: 'OPERATOR_REQUIRED', actions: assign(({ event }) => ({ operator: { reason: 'interruption' as const, detail: event.reason, roundInterrupted: true } })) },
          ADMIN_REQUESTED: { target: 'OPERATOR_REQUIRED', actions: assign({ operator: { reason: 'admin', detail: '', roundInterrupted: true } }) },
        },
      },

      ANSWERING: {
        initial: 'presenting',
        on: {
          INTERRUPTED: { target: 'OPERATOR_REQUIRED', actions: assign(({ event }) => ({ operator: { reason: 'interruption' as const, detail: event.reason, roundInterrupted: true } })) },
          ADMIN_REQUESTED: { target: 'OPERATOR_REQUIRED', actions: assign({ operator: { reason: 'admin', detail: '', roundInterrupted: true } }) },
        },
        states: {
          // Options are rendering; the timer has not started and input is not yet accepted.
          presenting: {
            on: { OPTIONS_SHOWN: { target: 'open', actions: assign(({ event }) => ({ shownAt: event.at })) } },
            after: { PRESENT_FALLBACK: { target: 'open', actions: assign(() => ({ shownAt: deps.now() })) } },
          },
          open: {
            after: { ANSWER_WINDOW: { target: '#game.ANSWER_LOCKED', actions: 'timeoutAnswer' } },
            on: {
              ANSWER: {
                target: '#game.ANSWER_LOCKED',
                actions: assign(({ context, event }) => {
                  const elapsed = Math.max(0, event.at - (context.shownAt ?? event.at));
                  const late = elapsed >= gp(context).answerMs;
                  return { pendingAnswer: late ? { selectedOptionId: null, elapsedMs: gp(context).answerMs } : { selectedOptionId: event.optionId, elapsedMs: elapsed } };
                }),
              },
            },
          },
        },
      },

      // Options are locked. The answer is persisted (transactionally, idempotently) before any feedback.
      ANSWER_LOCKED: {
        invoke: {
          src: 'submit',
          input: ({ context }) => ({ sessionId: context.plan!.sessionId, roundIndex: context.roundIndex, ...context.pendingAnswer! }),
          onDone: {
            target: 'REVEAL',
            actions: assign(({ context, event }) => ({
              lastResult: event.output,
              results: [...context.results.filter((r) => r.roundIndex !== event.output.roundIndex), event.output],
              totalScore: event.output.totalScore,
              currentRoundRecorded: true,
              celebrate: event.output.outcome === 'correct' ? context.celebrate + 1 : context.celebrate,
            })),
          },
          onError: { target: 'RECOVERABLE_ERROR', actions: { type: 'fail', params: ({ event }) => ({ kind: 'save' as const, retry: 'submit' as const, error: event.error }) } },
        },
      },

      REVEAL: {
        entry: 'cueOutcome',
        initial: 'playing',
        states: {
          playing: {
            invoke: {
              src: 'playSegment',
              input: ({ context }) => ({ url: round(context).audioUrl, startMs: round(context).cutMs, endMs: round(context).revealEndMs, token: context.roundToken, doneType: 'REVEAL_END' as const }),
            },
            on: {
              REVEAL_END: { guard: 'isCurrentToken', target: 'holding' },
              // The answer is already saved; a reveal playback problem must not block the game.
              AUDIO_FAILED: { guard: 'isCurrentToken', target: 'holding', actions: { type: 'log', params: ({ event }) => ({ level: 'warn' as const, message: `reveal audio: ${event.type === 'AUDIO_FAILED' ? event.reason : ''}` }) } },
            },
          },
          holding: { after: { FEEDBACK_HOLD: '#game.ROUND_SAVING' } },
        },
      },

      ROUND_SAVING: {
        invoke: {
          src: 'confirm',
          input: ({ context }) => ({ sessionId: context.plan!.sessionId, roundIndex: context.roundIndex }),
          onDone: [
            { guard: 'moreRounds', target: 'ROUND_WARMUP', actions: assign(({ context }) => ({ roundIndex: context.roundIndex + 1 })) },
            { target: 'SESSION_COMPLETING' },
          ],
          onError: { target: 'RECOVERABLE_ERROR', actions: { type: 'fail', params: ({ event }) => ({ kind: 'save' as const, retry: 'saving' as const, error: event.error }) } },
        },
      },

      SESSION_COMPLETING: {
        invoke: {
          src: 'complete',
          input: ({ context }) => ({ sessionId: context.plan!.sessionId }),
          onDone: { target: 'RESULTS', actions: assign(({ event }) => ({ summary: event.output })) },
          onError: { target: 'RECOVERABLE_ERROR', actions: { type: 'fail', params: ({ event }) => ({ kind: 'save' as const, retry: 'complete' as const, error: event.error }) } },
        },
      },

      RESULTS: {
        entry: 'stopAudio',
        after: { RESULTS_RESET: 'ATTRACT' },
        on: {
          ACTIVITY: { target: 'RESULTS', reenter: true },
          NEXT_PLAYER: 'ATTRACT',
          SHOW_LEADERBOARD: { guard: 'leaderboardVisible', target: 'LEADERBOARD', actions: assign({ leaderboardReturn: 'RESULTS' }) },
        },
      },

      LEADERBOARD: {
        initial: 'loading',
        after: {
          IDLE: [
            { guard: 'screenHidden', target: 'LEADERBOARD', reenter: true },
            { target: 'ATTRACT' },
          ],
        },
        on: {
          BACK: [{ guard: 'returnToResults', target: 'RESULTS' }, { target: 'ATTRACT' }],
          NEXT_PLAYER: 'ATTRACT',
        },
        states: {
          loading: {
            invoke: {
              src: 'leaderboard',
              onDone: { target: 'shown', actions: assign(({ event }) => ({ leaderboard: event.output })) },
              onError: { target: 'shown', actions: assign({ leaderboard: { competitionName: null, entries: [] } }) },
            },
          },
          shown: {},
        },
      },

      RECOVERABLE_ERROR: {
        entry: 'stopAudio',
        on: {
          RETRY: [
            { guard: { type: 'retryIs', params: { target: 'boot' } }, target: 'BOOTING' },
            { guard: { type: 'retryIs', params: { target: 'name' } }, target: 'NAME_ENTRY' },
            { guard: { type: 'retryIs', params: { target: 'instructions' } }, target: 'INSTRUCTIONS' },
            { guard: { type: 'retryIs', params: { target: 'prepare' } }, target: 'SESSION_PREPARING' },
            { guard: { type: 'retryIs', params: { target: 'warmup' } }, target: 'ROUND_WARMUP' },
            { guard: { type: 'retryIs', params: { target: 'submit' } }, target: 'ANSWER_LOCKED' },
            { guard: { type: 'retryIs', params: { target: 'saving' } }, target: 'ROUND_SAVING' },
            { guard: { type: 'retryIs', params: { target: 'complete' } }, target: 'SESSION_COMPLETING' },
          ],
          END: [
            { guard: 'inSession', target: 'ATTRACT', actions: 'endAfterError' },
            { target: 'ATTRACT' },
          ],
        },
      },

      OPERATOR_REQUIRED: {
        entry: 'stopAudio',
        initial: 'checking',
        on: { ADMIN_REQUESTED: { actions: [] } },
        states: {
          checking: {
            always: [
              { guard: ({ context }) => !!context.operator?.roundInterrupted && !!context.plan && !context.currentRoundRecorded, target: 'recording' },
              { target: 'awaiting' },
            ],
          },
          // The partly heard round is recorded as interrupted (not wrong) and never replayed.
          recording: {
            invoke: {
              src: 'interrupt',
              input: ({ context }) => ({ sessionId: context.plan!.sessionId, roundIndex: context.roundIndex, reason: context.operator?.detail || context.operator?.reason || 'interrupted' }),
              onDone: { target: 'awaiting', actions: assign(({ context }) => ({ currentRoundRecorded: true, plan: context.plan ? { ...context.plan, ranked: false } : null })) },
              onError: { target: 'awaiting', actions: { type: 'log', params: ({ event }) => ({ level: 'error' as const, message: `interrupt record failed: ${errorMessage(event.error)}` }) } },
            },
          },
          awaiting: {
            on: {
              RECHECK: { guard: { type: 'operatorReasonIs', params: { reason: 'not_ready' } }, target: '#game.BOOTING' },
              CONTENT_CHANGED: { guard: { type: 'operatorReasonIs', params: { reason: 'not_ready' } }, target: '#game.BOOTING' },
              OPERATOR_DONE: [
                { guard: { type: 'operatorReasonIs', params: { reason: 'recovery' } }, target: '#game.BOOTING' },
                { guard: { type: 'decisionIs', params: { decision: 'open_admin' } }, target: '#game.ATTRACT' },
                { guard: { type: 'decisionIs', params: { decision: 'end_session' } }, target: '#game.ATTRACT' },
                // Continue after an interrupted round: the interrupted round is skipped, never replayed.
                { guard: { type: 'decisionIs', params: { decision: 'continue_unranked' } }, target: '#game.ROUND_SAVING', actions: assign(({ context }) => ({ operator: null, plan: context.plan ? { ...context.plan, ranked: false } : null })) },
                // Admin gate cancelled when nothing timed was interrupted: resume safely.
                { guard: ({ context, event }) => event.type === 'OPERATOR_DONE' && event.decision === 'cancel' && (!context.plan || !!context.summary), target: '#game.ATTRACT' },
                { guard: ({ context, event }) => event.type === 'OPERATOR_DONE' && event.decision === 'cancel' && context.currentRoundRecorded, target: '#game.ROUND_SAVING', actions: assign({ operator: null }) },
                // Nothing of this round was heard yet (gate opened during warm-up/countdown): restart its warm-up.
                { guard: ({ event }) => event.type === 'OPERATOR_DONE' && event.decision === 'cancel', target: '#game.ROUND_WARMUP', actions: assign({ operator: null }) },
              ],
            },
          },
        },
      },
    },
  });
}

export type GameMachine = ReturnType<typeof createGameMachine>;
export type GameActor = ActorRefFrom<GameMachine>;

/** Coarse state name for the UI and for the main process (restore/idle checks). */
export function topState(value: unknown): string {
  return typeof value === 'string' ? value : Object.keys(value as object)[0] ?? 'UNKNOWN';
}
