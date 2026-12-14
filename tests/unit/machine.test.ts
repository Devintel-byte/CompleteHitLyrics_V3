import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActor } from 'xstate';
import { createGameMachine, topState } from '../../src/renderer/src/game/machine';
import { DEFAULT_SETTINGS } from '@shared/settings';
import { CORRECT_INDEX, FakeAudio, OPT, makeApi, makeBoot, makeDeps } from './fakes';

const G = { warmup: 2000, listen: 3000, answer: 5000, reveal: 2000, hold: 1500 };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function flush(ms = 0) {
  await vi.advanceTimersByTimeAsync(ms);
}

function start(depsBundle = makeDeps()) {
  const actor = createActor(createGameMachine(depsBundle.deps));
  actor.start();
  const state = () => topState(actor.getSnapshot().value);
  const sub = () => JSON.stringify(actor.getSnapshot().value);
  return { actor, state, sub, ...depsBundle };
}

/** Drives from ATTRACT to the answering phase of round 0, returning the time options were shown. */
async function toAnswering(t: ReturnType<typeof start>) {
  await flush();
  expect(t.state()).toBe('ATTRACT');
  t.actor.send({ type: 'PLAY' });
  t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
  await flush();
  expect(t.state()).toBe('INSTRUCTIONS');
  t.actor.send({ type: 'GO' });
  await flush();
  return advanceRoundToAnswering(t);
}

async function advanceRoundToAnswering(t: ReturnType<typeof start>) {
  expect(t.state()).toBe('ROUND_WARMUP');
  await flush(G.warmup);
  // No count-in between rounds: warm-up leads straight into the music.
  expect(t.state()).toBe('LISTENING');
  await flush(G.listen);
  expect(t.sub()).toContain('presenting');
  const shownAt = performance.now();
  t.actor.send({ type: 'OPTIONS_SHOWN', at: shownAt });
  expect(t.sub()).toContain('open');
  return shownAt;
}

async function finishReveal(t: ReturnType<typeof start>) {
  await flush(0);
  expect(t.state()).toBe('REVEAL');
  await flush(G.reveal + G.hold);
  await flush(0);
}

describe('game state machine', () => {
  it('plays a full five-song session with all phases in order', async () => {
    const t = start();
    const visited: string[] = [];
    t.actor.subscribe((s) => { const v = topState(s.value); if (visited.at(-1) !== v) visited.push(v); });
    let shownAt = await toAnswering(t);
    for (let r = 0; r < 5; r++) {
      if (r > 0) shownAt = await advanceRoundToAnswering(t);
      await flush(1000);
      t.actor.send({ type: 'ANSWER', optionId: OPT(r, CORRECT_INDEX[r]!), at: shownAt + 1000 });
      await finishReveal(t);
    }
    expect(t.state()).toBe('RESULTS');
    expect(t.actor.getSnapshot().context.summary?.finalScore).toBe(5 * 1400);
    expect(visited.slice(0, 13)).toEqual(['ATTRACT', 'NAME_ENTRY', 'INSTRUCTIONS', 'SESSION_PREPARING', 'ROUND_WARMUP', 'LISTENING', 'ANSWERING', 'ANSWER_LOCKED', 'REVEAL', 'ROUND_SAVING', 'ROUND_WARMUP', 'LISTENING', 'ANSWERING']);
    // listening and reveal play exactly the configured segments
    expect(t.audio.segments.slice(0, 2).map((s) => [s.startMs, s.endMs])).toEqual([[1000, 4000], [4000, 6000]]);
  });

  it('starts the answer timer only when options are shown, not when listening ends', async () => {
    const t = start();
    await toAnswering(t);
    // presenting delay would not count; elapsed measured from OPTIONS_SHOWN
    const ctx = t.actor.getSnapshot().context;
    expect(ctx.shownAt).not.toBeNull();
    await flush(G.answer - 1);
    expect(t.state()).toBe('ANSWERING');
    await flush(1);
    await flush(0);
    expect(['ANSWER_LOCKED', 'REVEAL']).toContain(t.state());
    expect(t.apiBundle.saved.get(0)?.outcome).toBe('timeout');
  });

  it('accepts only the first answer; rapid repeated taps never double-score', async () => {
    const t = start();
    const shownAt = await toAnswering(t);
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 0), at: shownAt + 500 });
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 1), at: shownAt + 510 });
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 0), at: shownAt + 520 });
    await flush(0);
    expect(t.apiBundle.calls.submit).toBe(1);
    expect(t.actor.getSnapshot().context.lastResult?.selectedOptionId).toBe(OPT(0, 0));
    expect(t.actor.getSnapshot().context.lastResult?.speedBonus).toBe(450);
  });

  it('ignores answers outside the answering state', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    t.actor.send({ type: 'GO' });
    await flush(G.warmup + 100);
    expect(t.state()).toBe('LISTENING');
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 0), at: performance.now() });
    expect(t.state()).toBe('LISTENING');
    expect(t.apiBundle.calls.submit).toBe(0);
  });

  it('treats an answer at exactly the deadline as a timeout', async () => {
    const t = start();
    const shownAt = await toAnswering(t);
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 0), at: shownAt + 5000 });
    await flush(0);
    expect(t.apiBundle.saved.get(0)?.outcome).toBe('timeout');
  });

  it('rejects late callbacks from a previous round (stale tokens)', async () => {
    const t = start();
    await toAnswering(t);
    const token = t.actor.getSnapshot().context.roundToken;
    t.actor.send({ type: 'LISTEN_END', token: token - 1 });
    t.actor.send({ type: 'REVEAL_END', token });
    expect(t.sub()).toContain('open');
  });

  it('wrong answers and timeouts still advance to the next round', async () => {
    const t = start();
    const shownAt = await toAnswering(t);
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 2), at: shownAt + 100 });
    await finishReveal(t);
    expect(t.actor.getSnapshot().context.roundIndex).toBe(1);
    await advanceRoundToAnswering(t);
    await flush(G.answer);
    await finishReveal(t);
    expect(t.actor.getSnapshot().context.roundIndex).toBe(2);
    expect([...t.apiBundle.saved.values()].map((r) => r.outcome)).toEqual(['incorrect', 'timeout']);
  });

  it('focus loss while listening interrupts and requires the operator (no player pause)', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    t.actor.send({ type: 'GO' });
    await flush(G.warmup + 500);
    expect(t.state()).toBe('LISTENING');
    t.actor.send({ type: 'INTERRUPTED', reason: 'the machine went to sleep' });
    await flush(0);
    expect(t.state()).toBe('OPERATOR_REQUIRED');
    expect(t.audio.segments[0]!.stopped).toBe(true);
    expect(t.apiBundle.calls.interrupt).toEqual([0]);
    // waiting does nothing: no timers advance the game
    await flush(60000);
    expect(t.state()).toBe('OPERATOR_REQUIRED');
    t.actor.send({ type: 'OPERATOR_DONE', decision: 'continue_unranked' });
    await flush(0);
    expect(t.state()).toBe('ROUND_WARMUP');
    expect(t.actor.getSnapshot().context.roundIndex).toBe(1); // interrupted question is not replayed
    expect(t.actor.getSnapshot().context.plan?.ranked).toBe(false);
  });

  it('audio device failure during answering-phase listening is an interruption, not a wrong answer', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    t.actor.send({ type: 'GO' });
    await flush(G.warmup + 200);
    t.audio.interrupt('audio_device_changed');
    await flush(0);
    expect(t.state()).toBe('OPERATOR_REQUIRED');
    expect(t.apiBundle.saved.get(0)?.outcome).toBe('interrupted');
  });

  it('an interruption during warm-up restarts the warm-up instead of interrupting the round', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    t.actor.send({ type: 'GO' });
    await flush(G.warmup - 500);
    expect(t.state()).toBe('ROUND_WARMUP');
    t.actor.send({ type: 'INTERRUPTED', reason: 'the screen was locked' });
    expect(t.state()).toBe('ROUND_WARMUP');
    // The warm-up starts over, so the music still waits a full warm-up after the interruption.
    await flush(G.warmup - 100);
    expect(t.state()).toBe('ROUND_WARMUP');
    await flush(100);
    expect(t.state()).toBe('LISTENING');
    expect(t.apiBundle.calls.interrupt).toEqual([]);
  });

  it('recovers from a failed save by retrying the same answer (idempotent)', async () => {
    const t = start();
    const shownAt = await toAnswering(t);
    t.apiBundle.failNextSubmits(1);
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, 0), at: shownAt + 1000 });
    await flush(0);
    expect(t.state()).toBe('RECOVERABLE_ERROR');
    expect(t.actor.getSnapshot().context.error?.kind).toBe('save');
    t.actor.send({ type: 'RETRY' });
    await flush(0);
    expect(t.state()).toBe('REVEAL');
    expect(t.actor.getSnapshot().context.lastResult?.roundScore).toBe(1400);
  });

  it('missing audio produces a recoverable asset error instead of an inaudible game', async () => {
    const audio = new FakeAudio();
    audio.failLoad = true;
    const t = start(makeDeps(audio));
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    t.actor.send({ type: 'GO' });
    await flush(0);
    expect(t.state()).toBe('RECOVERABLE_ERROR');
    expect(t.actor.getSnapshot().context.error?.kind).toBe('asset');
  });

  it('returns to attract after the results idle duration and clears the previous player', async () => {
    const t = start();
    let shownAt = await toAnswering(t);
    for (let r = 0; r < 5; r++) {
      if (r > 0) shownAt = await advanceRoundToAnswering(t);
      t.actor.send({ type: 'ANSWER', optionId: OPT(r, 0), at: shownAt + 200 });
      await finishReveal(t);
    }
    expect(t.state()).toBe('RESULTS');
    await flush(20000);
    expect(t.state()).toBe('ATTRACT');
    const c = t.actor.getSnapshot().context;
    expect(c.plan).toBeNull();
    expect(c.nickname).toBe('');
    expect(c.results).toEqual([]);
  });

  it('shows the operator gate at boot when an earlier session needs recovery', async () => {
    const t = start(makeDeps(new FakeAudio(), makeApi(undefined, makeBoot({ pendingRecovery: [{ sessionId: 'x', nickname: 'n', roundsSaved: 1, totalRounds: 5, startedAt: '', reason: 'app_terminated' }] }))));
    await flush();
    expect(t.state()).toBe('OPERATOR_REQUIRED');
    expect(t.actor.getSnapshot().context.operator?.reason).toBe('recovery');
  });

  it('shows the operator gate when content is not ready', async () => {
    const t = start(makeDeps(new FakeAudio(), makeApi(undefined, makeBoot({ ready: false, notReadyReasons: ['No pack is live.'] }))));
    await flush();
    expect(t.state()).toBe('OPERATOR_REQUIRED');
    expect(t.actor.getSnapshot().context.operator?.reason).toBe('not_ready');
  });

  it('abandons a created session when the player goes back or idles on instructions', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    await flush(60000);
    expect(t.state()).toBe('ATTRACT');
    expect(t.apiBundle.calls.abandon).toEqual(['idle_timeout']);
  });

  it('keeps the player on name entry with a message when the nickname is rejected', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: '   ' });
    await flush();
    expect(t.state()).toBe('NAME_ENTRY');
    expect(t.actor.getSnapshot().context.nicknameError).toBe('Enter a name');
  });
});

describe('minimising the booth', () => {
  /*
   * Losing focus is not an interruption. These cover the two ways the old behaviour destroyed a
   * player's game: a round jumping to the operator screen, and the idle timer abandoning a session
   * while nobody could see the screen.
   */
  it('does not interrupt a round in progress', async () => {
    const t = start();
    const shownAt = await toAnswering(t);
    expect(t.state()).toBe('ANSWERING');

    // The machine is told nothing about blur or visibility, because nothing sends those any more.
    t.hidden.value = true;
    await flush(100);
    expect(t.state()).toBe('ANSWERING');
    expect(t.apiBundle.calls.interrupt).toEqual([]);

    // Coming back, the player answers and the round scores as normal.
    t.hidden.value = false;
    t.actor.send({ type: 'ANSWER', optionId: OPT(0, CORRECT_INDEX[0]!), at: shownAt + 500 });
    await flush();
    expect(t.apiBundle.calls.submit).toBe(1);
    expect(t.apiBundle.calls.interrupt).toEqual([]);
    expect(t.apiBundle.calls.abandon).toEqual([]);
  });

  it('does not abandon a session when the idle timer elapses while hidden', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    expect(t.state()).toBe('INSTRUCTIONS');

    t.hidden.value = true;
    await flush(5 * 60_000); // far beyond the idle timeout
    expect(t.state()).toBe('INSTRUCTIONS');
    expect(t.apiBundle.calls.abandon).toEqual([]);

    // Once it is back on screen the player carries on from where they were.
    t.hidden.value = false;
    t.actor.send({ type: 'GO' });
    await flush(G.warmup + 500);
    expect(t.state()).toBe('LISTENING');
  });

  it('still times out normally when the booth is on screen and nobody is there', async () => {
    const t = start();
    await flush();
    t.actor.send({ type: 'PLAY' });
    t.actor.send({ type: 'SUBMIT_NAME', nickname: 'Ada' });
    await flush();
    expect(t.state()).toBe('INSTRUCTIONS');
    await flush(DEFAULT_SETTINGS.gameplay.idleTimeoutMs + 500);
    expect(t.state()).toBe('ATTRACT');
    expect(t.apiBundle.calls.abandon).toEqual(['idle_timeout']);
  });
});
