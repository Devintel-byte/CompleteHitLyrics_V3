import { useEffect, useMemo, useRef, useState } from 'react';
import { useMachine } from '@xstate/react';
import { createGameMachine, topState, type GameApi } from '../game/machine';
import { AudioEngine } from '../game/audio-engine';
import { unwrap, errorMessage } from '../lib/api';
import { useTheme } from '../lib/use-theme';
import { Confetti } from '../ui/confetti';
import { BRAND } from '../lib/brand';
import {
  AnsweringScreen, AttractScreen, ErrorScreen, Hud, InstructionsScreen, LeaderboardScreen, ListeningScreen, Message,
  NameEntryScreen, OperatorScreen, ResultsScreen, RevealScreen, type OperatorChoice,
} from './screens';

/**
 * The states of a player's run, from loading the first song to the final save. These sit on the
 * festival stage artwork; everything around them (attract, name entry, results…) sits on the plain
 * brand field with the logos placed explicitly.
 */
const IN_GAME = new Set(['SESSION_PREPARING', 'ROUND_WARMUP', 'LISTENING', 'ANSWERING', 'ANSWER_LOCKED', 'REVEAL', 'ROUND_SAVING', 'SESSION_COMPLETING']);

const cth = window.cth;

const gameApi: GameApi = {
  boot: () => unwrap(cth.boot()),
  createSession: (nickname) => unwrap(cth.createSession({ nickname })),
  submitAnswer: (p) => unwrap(cth.submitAnswer(p)),
  confirmRound: (sessionId, roundIndex) => unwrap(cth.confirmRound({ sessionId, roundIndex })),
  interruptRound: (sessionId, roundIndex, reason) => unwrap(cth.interruptRound({ sessionId, roundIndex, reason: reason.slice(0, 80) })),
  completeSession: (sessionId) => unwrap(cth.completeSession({ sessionId })),
  abandonSession: (sessionId, reason) => unwrap(cth.abandonSession({ sessionId, reason })),
  leaderboard: () => unwrap(cth.leaderboard()),
  log: (level, message) => void cth.log({ level, message: message.slice(0, 2000) }),
};

export const audio = new AudioEngine();

function usePrefersReducedMotion(): boolean {
  const [v, setV] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const m = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setV(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return v;
}

/**
 * Whether the booth window is off screen, as reported by the main process. A ref, because the state
 * machine reads it synchronously when an idle timer fires.
 */
const offScreen = { current: false };

export function App() {
  const machine = useMemo(() => createGameMachine({ api: gameApi, audio, now: () => performance.now(), isHidden: () => offScreen.current }), []);
  const [snap, send, actor] = useMachine(machine);
  const state = topState(snap.value);
  const c = snap.context;
  const settings = c.plan?.settings ?? c.boot?.settings ?? null;
  const systemReduced = usePrefersReducedMotion();
  const reduced = settings ? (settings.display.reducedMotion === 'system' ? systemReduced : settings.display.reducedMotion === 'on') : systemReduced;
  const inSession = !!c.plan && !c.summary;

  // Report coarse state to the main process (admin access and restore are only allowed when idle).
  useEffect(() => { void cth.reportState({ state, inSession }); }, [state, inSession]);

  /*
   * External events: a genuine interruption, the admin shortcut, content changes.
   *
   * Losing focus is NOT an interruption. Minimising the booth, clicking the dashboard on another
   * monitor or alt-tabbing all fire blur and visibilitychange, and none of them mean the player
   * stopped playing. The round keeps running (background throttling is off, so timers and audio
   * carry on), and only the main process decides a session was really interrupted: the machine
   * sleeping or the screen locking.
   */
  useEffect(() => {
    const offs = [
      cth.onInterrupted((reason) => send({ type: 'INTERRUPTED', reason })),
      cth.onVisibility((onScreen) => {
        offScreen.current = !onScreen;
        if (onScreen) send({ type: 'ACTIVITY' }); // back on screen: idle countdowns start again
      }),
      cth.onAdminRequested(() => send({ type: 'ADMIN_REQUESTED' })),
      cth.onContentChanged(() => send({ type: 'CONTENT_CHANGED' })),
    ];
    return () => offs.forEach((o) => o());
  }, [send]);

  // Activity resets idle timers outside timed gameplay; keys 1-3 answer only while answering.
  const lastActivity = useRef(0);
  useEffect(() => {
    const activity = () => {
      const now = performance.now();
      if (now - lastActivity.current > 500) { lastActivity.current = now; actor.send({ type: 'ACTIVITY' }); }
    };
    const onKey = (e: KeyboardEvent) => {
      activity();
      // Staff shortcut (also handled in the main process).
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        if (!e.repeat) void cth.requestAdmin();
        return;
      }
      if (e.repeat) return;
      const snapNow = actor.getSnapshot();
      if (topState(snapNow.value) !== 'ANSWERING' || !['1', '2', '3'].includes(e.key)) return;
      const opt = snapNow.context.plan?.rounds[snapNow.context.roundIndex]?.options[Number(e.key) - 1];
      if (opt) {
        e.preventDefault();
        actor.send({ type: 'ANSWER', optionId: opt.id, at: performance.now() });
      }
    };
    window.addEventListener('pointerdown', activity, { capture: true });
    window.addEventListener('keydown', onKey, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', activity, { capture: true });
      window.removeEventListener('keydown', onKey, { capture: true });
    };
  }, [actor]);

  // Volumes follow the frozen session settings (or current settings when idle).
  useEffect(() => {
    if (settings) audio.setVolumes(settings.audio.musicVolume, settings.audio.uiVolume, settings.audio.sfxEnabled);
  }, [settings]);

  // Free decoded audio between players.
  useEffect(() => { if (state === 'ATTRACT') audio.releaseCache(); }, [state]);

  // Hidden admin gesture: 5 taps in the top-left corner within 3 seconds.
  const taps = useRef<number[]>([]);
  const cornerTap = () => {
    const now = performance.now();
    taps.current = [...taps.current.filter((t) => now - t < 3000), now];
    if (taps.current.length >= 5) { taps.current = []; void cth.requestAdmin(); }
  };

  useTheme(settings?.theme);
  const branding = c.boot?.branding;
  const round = c.plan?.rounds[c.roundIndex];
  const hud = c.plan && round ? <Hud round={c.roundIndex + 1} total={c.plan.rounds.length} score={c.totalScore} /> : null;
  const confetti = c.plan?.settings.confetti;
  const captionConfig = {
    fontScale: settings?.captions.fontScale ?? 1,
    bottomOffset: settings?.captions.bottomOffset ?? 4,
  };

  let body: React.ReactNode = null;
  switch (state) {
    case 'BOOTING':
      body = <Message title="LOADING" testId="screen-booting" />;
      break;
    case 'ATTRACT':
      body = c.boot && <AttractScreen boot={c.boot} onPlay={() => send({ type: 'PLAY' })} onLeaderboard={() => send({ type: 'SHOW_LEADERBOARD' })} onCornerTap={cornerTap} />;
      break;
    case 'NAME_ENTRY':
      body = <NameEntryScreen maxLength={c.boot!.settings.gameplay.nicknameMaxLength} serverError={c.nicknameError} busy={snap.matches({ NAME_ENTRY: 'creating' })}
        onSubmit={(n) => send({ type: 'SUBMIT_NAME', nickname: n })} onBack={() => send({ type: 'BACK' })} />;
      break;
    case 'INSTRUCTIONS':
      body = <InstructionsScreen rounds={c.plan!.rounds.length} answerSeconds={Math.round(c.plan!.settings.gameplay.answerMs / 1000)}
        onGo={() => {
          // AudioContext must be created/resumed inside the player's gesture.
          try { audio.unlock(); } catch (e) { cth.log({ level: 'error', message: `audio unlock: ${errorMessage(e)}` }); }
          send({ type: 'GO' });
        }}
        onBack={() => send({ type: 'BACK' })} />;
      break;
    case 'SESSION_PREPARING':
      body = <Message title="GET READY" testId="screen-preparing" />;
      break;
    case 'ROUND_WARMUP':
      body = <><Message title={round?.warmupText || 'Get ready.'} sub={`ROUND ${c.roundIndex + 1} OF ${c.plan!.rounds.length}`} testId="screen-warmup" /></>;
      break;
    case 'LISTENING':
      body = round && <ListeningScreen round={round} captions={captionConfig} />;
      break;
    case 'ANSWERING':
    case 'ANSWER_LOCKED':
      body = round && <AnsweringScreen round={round} shownAt={c.shownAt} answerMs={c.plan!.settings.gameplay.answerMs} locked={state === 'ANSWER_LOCKED'}
        selectedId={c.pendingAnswer?.selectedOptionId ?? null}
        onAnswer={(id) => send({ type: 'ANSWER', optionId: id, at: performance.now() })}
        onShown={(at) => send({ type: 'OPTIONS_SHOWN', at })} />;
      break;
    case 'REVEAL':
    case 'ROUND_SAVING':
      body = round && c.lastResult && <RevealScreen round={round} result={c.lastResult} copy={c.plan!.settings.copy} captions={captionConfig} />;
      break;
    case 'SESSION_COMPLETING':
      body = <Message title="FINAL SCORE…" testId="screen-completing" />;
      break;
    case 'RESULTS':
      body = c.summary && <ResultsScreen summary={c.summary} heading={c.plan!.settings.copy.resultsHeading} ranked={c.plan!.ranked && c.summary.status === 'completed'}
        leaderboardVisible={c.plan!.settings.display.leaderboardVisible}
        onNext={() => send({ type: 'NEXT_PLAYER' })} onLeaderboard={() => send({ type: 'SHOW_LEADERBOARD' })} />;
      break;
    case 'LEADERBOARD':
      body = <LeaderboardScreen board={c.leaderboard} highlight={c.summary?.sessionId ?? null} loading={snap.matches({ LEADERBOARD: 'loading' })} onBack={() => send({ type: 'BACK' })} />;
      break;
    case 'RECOVERABLE_ERROR':
      body = <ErrorScreen kind={c.error?.kind ?? 'unknown'} message={c.error?.message ?? ''}
        onRetry={() => {
          if (c.error?.retry === 'instructions') { try { audio.unlock(); } catch { /* reported by the retry */ } }
          send({ type: 'RETRY' });
        }}
        onEnd={() => send({ type: 'END' })} />;
      break;
    case 'OPERATOR_REQUIRED':
      body = operatorGate();
      break;
  }

  function operatorGate() {
    const op = c.operator;
    const resolve = async (action: Parameters<typeof cth.operatorResolve>[0]['action']) => unwrap(cth.operatorResolve({ action }));
    if (!op) return null;
    if (op.reason === 'not_ready') {
      return <OperatorScreen title="OPERATOR NEEDED" body={`The game is not ready.\n${op.detail}`}
        choices={[{ label: 'OPEN DASHBOARD', primary: true, testId: 'op-open-admin', onChoose: async () => { await resolve({ kind: 'open_admin', sessionId: null }); } },
          { label: 'CHECK AGAIN', testId: 'op-recheck', onChoose: async () => { send({ type: 'RECHECK' }); } }]} />;
    }
    if (op.reason === 'recovery') {
      const p = c.boot?.pendingRecovery[0];
      if (!p) return null;
      const choices: OperatorChoice[] = [
        { label: 'KEEP AS INTERRUPTED', primary: true, testId: 'op-keep', onChoose: async () => { await resolve({ kind: 'recovery', sessionId: p.sessionId, decision: 'keep_interrupted' }); send({ type: 'OPERATOR_DONE', decision: 'resolved' }); } },
        { label: 'MARK ABANDONED', testId: 'op-abandon', onChoose: async () => { await resolve({ kind: 'recovery', sessionId: p.sessionId, decision: 'mark_abandoned' }); send({ type: 'OPERATOR_DONE', decision: 'resolved' }); } },
      ];
      return <OperatorScreen title="SESSION INTERRUPTED" choices={choices}
        body={`"${p.nickname}" stopped unexpectedly (${p.reason}). ${p.roundsSaved} of ${p.totalRounds} rounds were saved. The session will not be ranked and will not be replayed.`} />;
    }
    const sessionId = c.plan && !c.summary ? c.plan.sessionId : null;
    if (op.reason === 'interruption' || (op.reason === 'admin' && op.roundInterrupted)) {
      return <OperatorScreen title="PLAY PAUSED"
        body={`This round was interrupted${op.detail ? ` (${op.detail})` : ''}. It is recorded as interrupted, not wrong, and won't be replayed. The session is no longer ranked.`}
        choices={[
          ...(sessionId ? [{ label: 'CONTINUE (UNRANKED)', primary: true, testId: 'op-continue', onChoose: async () => { await resolve({ kind: 'interruption', sessionId, decision: 'continue_unranked' }); send({ type: 'OPERATOR_DONE', decision: 'continue_unranked' }); } }] : []),
          ...(sessionId ? [{ label: 'END SESSION', testId: 'op-end', onChoose: async () => { await resolve({ kind: 'interruption', sessionId, decision: 'end_session' }); send({ type: 'OPERATOR_DONE', decision: 'end_session' }); } }] : []),
          { label: 'END & OPEN DASHBOARD', testId: 'op-open-admin', onChoose: async () => { await resolve({ kind: 'open_admin', sessionId }); send({ type: 'OPERATOR_DONE', decision: 'open_admin' }); } },
        ]} />;
    }
    return <OperatorScreen title="OPERATOR ACCESS"
      body={sessionId ? 'A player session is in progress. Opening the dashboard ends it (unranked).' : 'Open the operator dashboard?'}
      choices={[
        { label: sessionId ? 'END SESSION & OPEN DASHBOARD' : 'OPEN DASHBOARD', primary: true, testId: 'op-open-admin', onChoose: async () => { await resolve({ kind: 'open_admin', sessionId }); send({ type: 'OPERATOR_DONE', decision: 'open_admin' }); } },
        { label: 'BACK TO GAME', testId: 'op-cancel', onChoose: async () => { send({ type: 'OPERATOR_DONE', decision: 'cancel' }); } },
      ]} />;
  }

  const showHud = hud && ['ROUND_WARMUP', 'LISTENING', 'ANSWERING', 'ANSWER_LOCKED', 'REVEAL', 'ROUND_SAVING'].includes(state);
  const scene = IN_GAME.has(state) ? 'photo' : 'field';
  return (
    <div className="stage" data-reduced-motion={reduced} data-state={state} data-scene={scene}>
      <div className="stage-bg" aria-hidden="true">
        {scene === 'photo' && (branding?.backgroundUrl
          ? <img src={branding.backgroundUrl} alt="" />
          : <img className="stage-art" src={BRAND.stage} alt="" />)}
      </div>
      {/*
        The stage artwork carries both marks itself. Everywhere else (the plain field, or an
        operator's own background during play) they are placed here, in the same corners.
      */}
      {(scene === 'field' || !!branding?.backgroundUrl) && (
        <>
          {state !== 'ATTRACT' && <img className="brand-corner" src={BRAND.logoOnDark} alt={BRAND.eventName} />}
          <div className="sponsor" data-testid="sponsor">
            <span>Sponsored by</span>
            <img src={BRAND.sponsorLogo} alt={BRAND.sponsorName} />
          </div>
        </>
      )}
      {showHud && hud}
      {body}
      {confetti && (
        <Confetti trigger={state === 'REVEAL' || state === 'ROUND_SAVING' ? c.celebrate : 0} durationMs={confetti.durationMs} intensity={confetti.intensity} colors={confetti.colors}
          reducedMotion={!confetti.enabled ? 'off' : reduced ? confetti.reducedMotion : 'full'} />
      )}
    </div>
  );
}
