import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Clock, MusicNotes, Trophy, X } from '@phosphor-icons/react';
import { Captions } from './Captions';
import type { AnswerResult, BootInfo, LeaderboardView, PlanRound, SessionSummary } from '@shared/ipc';
import { NICKNAME_ERRORS, validateNickname } from '@shared/nickname';
import { displaySeconds, remainingFraction, remainingMs } from '@shared/timing';
import { truncateDisplay, displayLength } from '@shared/text';

// ------------------------------------------------------------------ shared pieces
export function Hud({ round, total, score }: { round: number; total: number; score: number }) {
  return (
    <header className="hud" data-testid="hud">
      <div className="chip">ROUND <strong data-testid="round">{round}/{total}</strong></div>
      <div className="dots" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => <span key={i} className={`dot ${i < round - 1 ? 'done' : i === round - 1 ? 'now' : ''}`} />)}
      </div>
      <div className="chip">SCORE <strong data-testid="score">{score.toLocaleString('en')}</strong></div>
    </header>
  );
}

// ------------------------------------------------------------------ attract
export function AttractScreen({ boot, onPlay, onLeaderboard, onCornerTap }: { boot: BootInfo; onPlay(): void; onLeaderboard(): void; onCornerTap(): void }) {
  const c = boot.settings.copy;
  return (
    <main className="center attract" data-testid="screen-attract">
      <button className="corner-hotspot" aria-hidden="true" tabIndex={-1} onPointerDown={onCornerTap} />
      {boot.branding.logoUrl && <img className="brand-logo" src={boot.branding.logoUrl} alt="" />}
      <div className="attract-lockup">
        <h1 className="display attract-title">{c.attractHeading}</h1>
        {/*
          The cut: the bar runs, then stops dead. It is the whole idea of the game, stated once,
          and it is the only ornament on the screen.
        */}
        <span className="cut-mark" aria-hidden="true"><i /></span>
        <p className="sub">{c.attractSubheading}</p>
      </div>
      <button className="btn hero" onClick={onPlay} data-testid="play">{c.playLabel}</button>
      {boot.settings.display.leaderboardVisible && (
        <button className="btn ghost" onClick={onLeaderboard} data-testid="attract-leaderboard"><Trophy size="1em" style={{ verticalAlign: '-0.12em' }} /> LEADERBOARD</button>
      )}
      <span className="version">v{boot.appVersion}</span>
    </main>
  );
}

// ------------------------------------------------------------------ name entry
const ROWS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

export function NameEntryScreen({ maxLength, serverError, busy, onSubmit, onBack }: { maxLength: number; serverError: string | null; busy: boolean; onSubmit(n: string): void; onBack(): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const set = (v: string) => {
    setError(null);
    setName(truncateDisplay(v.replace(/[\r\n\t]/g, ''), maxLength));
  };
  const submit = () => {
    const r = validateNickname(name, maxLength);
    if (!r.ok) return setError(NICKNAME_ERRORS[r.reason]);
    onSubmit(r.value);
  };
  const key = (k: string) => () => { set(name + k); input.current?.focus(); };
  const shown = error ?? serverError;
  return (
    <main className="center" data-testid="screen-name">
      <h1 className="display huge">YOUR NAME</h1>
      <div className="name-wrap">
        <input
          ref={input}
          className="name-input"
          value={name}
          inputMode="none"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Enter nickname"
          aria-label="Nickname"
          data-testid="nickname"
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
        />
        <div className="name-meta">
          <span className="err" role="alert">{shown ?? ''}</span>
          <span>{displayLength(name)}/{maxLength}</span>
        </div>
        <div className="kbd" aria-hidden="false">
          {ROWS.map((row) => (
            <div className="kbd-row" key={row}>
              {row.split('').map((ch) => <button type="button" key={ch} onClick={key(ch)}>{ch}</button>)}
            </div>
          ))}
          <div className="kbd-row">
            <button type="button" className="mid" onClick={key('-')}>-</button>
            <button type="button" className="wide" onClick={key(' ')} aria-label="Space">SPACE</button>
            <button type="button" className="mid" onClick={() => { set(Array.from(name).slice(0, -1).join('')); input.current?.focus(); }} aria-label="Delete">DEL</button>
          </div>
        </div>
      </div>
      <div className="actions">
        <button className="btn ghost" onClick={onBack} data-testid="back">BACK</button>
        <button className="btn" onClick={submit} disabled={busy} data-testid="start">START</button>
      </div>
    </main>
  );
}

// ------------------------------------------------------------------ instructions
export function InstructionsScreen({ rounds, answerSeconds, onGo, onBack }: { rounds: number; answerSeconds: number; onGo(): void; onBack(): void }) {
  return (
    <main className="center" data-testid="screen-instructions">
      <h1 className="display mega">Listen. Pick. Score.</h1>
      <p className="sub" data-testid="instructions-numbers">{rounds} songs. {answerSeconds} seconds each.</p>
      <div className="actions">
        <button className="btn ghost" onClick={onBack}>BACK</button>
        <button className="btn hero" onClick={onGo} data-testid="go">LET&apos;S GO</button>
      </div>
    </main>
  );
}

export function Message({ title, sub, testId }: { title: string; sub?: string; testId: string }) {
  return (
    <main className="center" data-testid={testId}>
      <h1 className="display big">{title}</h1>
      {sub && <p className="sub">{sub}</p>}
    </main>
  );
}

// ------------------------------------------------------------------ countdown & listening
export function CountdownScreen({ value }: { value: number }) {
  return (
    <main className="center" data-testid="screen-countdown">
      <div key={value} className="count" aria-live="assertive">{value}</div>
    </main>
  );
}

export function ListeningScreen({ round, captions }: { round: PlanRound; captions: CaptionConfig }) {
  const dur = round.cutMs - round.listeningStartMs;
  const bar = useRef<HTMLDivElement>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  useEffect(() => {
    const start = performance.now();
    setStartedAt(start);
    let f = 0;
    const tick = (now: number) => {
      if (bar.current) bar.current.style.transform = `scaleX(${Math.min(1, (now - start) / dur)})`;
      if (now - start < dur) f = requestAnimationFrame(tick);
    };
    f = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(f);
  }, [dur]);
  // `round.captions.listening` is clamped at the cut point in the main process.
  const cues = round.captions?.listening ?? [];
  return (
    <main className="center has-captions" data-testid="screen-listening">
      <h1 className="display mega">LISTEN…</h1>
      <div className="eq" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <span key={i} style={{ height: `${40 + ((i * 37) % 60)}%` }} />)}</div>
      <div className="progress" aria-hidden="true"><div ref={bar} style={{ transform: 'scaleX(0)' }} /></div>
      <Captions cues={cues} startedAt={startedAt} fontScale={captions.fontScale} bottomOffset={captions.bottomOffset} testId="captions-listening" />
    </main>
  );
}

/** Caption presentation options, taken from the operator's settings. */
export interface CaptionConfig { fontScale: number; bottomOffset: number }

// ------------------------------------------------------------------ answering + feedback
export function Timer({ shownAt, durationMs }: { shownAt: number | null; durationMs: number }) {
  const [remaining, setRemaining] = useState(durationMs);
  useEffect(() => {
    if (shownAt === null) return;
    let f = 0;
    const tick = () => {
      // Display derived from the deadline; the scoring clock lives in the state machine.
      const r = remainingMs(shownAt + durationMs, performance.now());
      setRemaining(r);
      if (r > 0) f = requestAnimationFrame(tick);
    };
    f = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(f);
  }, [shownAt, durationMs]);
  const frac = remainingFraction(remaining, durationMs);
  const R = 45, C = 2 * Math.PI * R;
  const secs = displaySeconds(remaining);
  return (
    <div className={`timer ${secs <= 2 ? 'low' : ''}`} role="timer" aria-label={`${secs} seconds left`} data-testid="timer">
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={R} fill="none" stroke="rgba(255,248,236,0.15)" strokeWidth="8" />
        <circle cx="50" cy="50" r={R} fill="none" stroke={secs <= 2 ? 'var(--wrong)' : 'var(--primary)'} strokeWidth="8" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - frac)} />
      </svg>
      <span className="num">{secs}</span>
      <span className="label">SECONDS</span>
    </div>
  );
}

type OptionState = 'open' | 'locked';

export function AnswerList({ options, state, selectedId, result, onAnswer, onShown }: {
  options: { id: string; text: string }[];
  state: OptionState;
  selectedId: string | null;
  result: AnswerResult | null;
  onAnswer?(id: string): void;
  onShown?(at: number): void;
}) {
  // Report "interactive" only after the options are laid out and painted.
  useLayoutEffect(() => {
    if (!onShown) return;
    let f2 = 0;
    const f1 = requestAnimationFrame(() => { f2 = requestAnimationFrame(() => onShown(performance.now())); });
    return () => { cancelAnimationFrame(f1); cancelAnimationFrame(f2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="answer-col" role="group" aria-label="Answers">
      {options.map((o, i) => {
        let cls = '';
        let tag: ReactNode = null;
        if (result) {
          const isCorrect = o.id === result.correctOptionId;
          const isPicked = o.id === result.selectedOptionId;
          if (isCorrect && isPicked) { cls = 'is-correct'; tag = <span className="tag"><Check aria-hidden="true" /> CORRECT</span>; }
          else if (isPicked) { cls = 'is-wrong'; tag = <span className="tag"><X aria-hidden="true" /> YOUR PICK</span>; }
          else if (isCorrect) { cls = 'reveal-correct'; tag = <span className="tag"><Check aria-hidden="true" /> ANSWER</span>; }
          else cls = 'dim';
        } else if (state === 'locked') cls = o.id === selectedId ? 'selected pressed' : 'dim';
        return (
          <button
            key={o.id}
            type="button"
            className={`answer ${cls}`}
            disabled={state !== 'open'}
            aria-pressed={o.id === selectedId}
            data-testid={`answer-${i + 1}`}
            data-option-id={o.id}
            onPointerDown={(e) => { if (state === 'open' && e.isPrimary) { e.preventDefault(); onAnswer?.(o.id); } }}
            onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && state === 'open') { e.preventDefault(); onAnswer?.(o.id); } }}
          >
            <span className="key" aria-hidden="true">{i + 1}</span>
            <span className="text">{o.text}</span>
            {tag}
          </button>
        );
      })}
    </div>
  );
}

export function AnsweringScreen({ round, shownAt, answerMs, selectedId, locked, onAnswer, onShown }: {
  round: PlanRound; shownAt: number | null; answerMs: number; selectedId: string | null; locked: boolean; onAnswer(id: string): void; onShown(at: number): void;
}) {
  return (
    <main className="answer-area" data-testid="screen-answering">
      <section>
        <h1 className="prompt">COMPLETE IT</h1>
        <AnswerList options={round.options} state={locked || shownAt === null ? (locked ? 'locked' : 'open') : 'open'} selectedId={selectedId} result={null} onAnswer={onAnswer} onShown={onShown} />
      </section>
      <Timer shownAt={locked ? null : shownAt} durationMs={answerMs} />
    </main>
  );
}

export function RevealScreen({ round, result, copy, captions }: {
  round: PlanRound; result: AnswerResult; copy: { correct: string; incorrect: string; timeout: string }; captions: CaptionConfig;
}) {
  const text = result.outcome === 'correct' ? copy.correct : result.outcome === 'timeout' ? copy.timeout : copy.incorrect;
  const Icon = result.outcome === 'correct' ? Check : result.outcome === 'timeout' ? Clock : X;
  return (
    <main className="answer-area" data-testid="screen-reveal" data-outcome={result.outcome}>
      <section>
        <h1 className={`feedback ${result.outcome}`} data-testid="feedback">
          <Icon size="0.9em" strokeWidth={3} aria-hidden="true" /> {text}
          {result.outcome === 'correct' && <span className="points" data-testid="points">+{result.basePoints} · SPEED +{result.speedBonus}</span>}
          {result.outcome !== 'correct' && <span className="points">+0</span>}
        </h1>
        <AnswerList options={round.options} state="locked" selectedId={result.selectedOptionId} result={result} />
        {round.reveal && <div className="reveal-meta" data-testid="reveal-meta"><MusicNotes size="1em" weight="fill" aria-hidden="true" /> {round.reveal.songTitle} — {round.reveal.artist}</div>}
      </section>
      {/* The cut-to-reveal caption: the missing lyric, shown only now that it is public. */}
      <Captions cues={round.captions?.reveal ?? []} startedAt={null} fontScale={captions.fontScale} bottomOffset={captions.bottomOffset} testId="captions-reveal" />
      <div style={{ width: 'calc(var(--u) * 24)' }} />
    </main>
  );
}

// ------------------------------------------------------------------ results & leaderboard
export function ResultsScreen({ summary, heading, ranked, onNext, onLeaderboard, leaderboardVisible }: {
  summary: SessionSummary; heading: string; ranked: boolean; onNext(): void; onLeaderboard(): void; leaderboardVisible: boolean;
}) {
  return (
    <main className="center" data-testid="screen-results">
      <h1 className="display huge">{summary.performanceTitle ?? heading}</h1>
      <div className="nick" data-testid="result-nickname">{summary.nickname}</div>
      <div className="score-big" data-testid="final-score">{summary.finalScore.toLocaleString('en')}</div>
      <div className="stat-row">
        <span className="chip"><strong data-testid="correct-count">{summary.correctCount}/{summary.totalRounds}</strong> CORRECT</span>
        <span className="chip">MAX <strong>{summary.maxScore.toLocaleString('en')}</strong></span>
        {ranked && summary.rank !== null && <span className="chip">RANK <strong data-testid="rank">#{summary.rank}</strong></span>}
        {!ranked && <span className="chip" data-testid="unranked">UNRANKED</span>}
      </div>
      <div className="actions">
        {leaderboardVisible && <button className="btn secondary" onClick={onLeaderboard} data-testid="results-leaderboard">LEADERBOARD</button>}
        <button className="btn hero" onClick={onNext} data-testid="next-player">NEXT PLAYER</button>
      </div>
    </main>
  );
}

export function LeaderboardScreen({ board, highlight, onBack, loading }: { board: LeaderboardView | null; highlight: string | null; onBack(): void; loading: boolean }) {
  return (
    <main className="center" data-testid="screen-leaderboard">
      <h1 className="display huge">LEADERBOARD</h1>
      {board?.competitionName && <p className="sub" style={{ fontSize: 'calc(var(--u) * 1.8)' }}>{board.competitionName}</p>}
      <div className="board">
        {loading && <p className="sub">Loading…</p>}
        {!loading && (board?.entries.length ?? 0) === 0 && <p className="sub">No scores yet. Be the first!</p>}
        {board?.entries.map((e) => (
          <div key={e.sessionId} className={`board-row ${e.sessionId === highlight ? 'me' : ''}`} data-testid="board-row">
            <span className="rank">#{e.rank}</span>
            <span className="who">{e.nickname}</span>
            <span className="tabular">{e.correctCount} <Check size="0.8em" weight="bold" aria-hidden="true" /></span>
            <span className="pts">{e.score.toLocaleString('en')}</span>
          </div>
        ))}
      </div>
      <button className="btn" onClick={onBack} autoFocus data-testid="leaderboard-back">BACK</button>
    </main>
  );
}

// ------------------------------------------------------------------ errors & operator
export function ErrorScreen({ kind, message, onRetry, onEnd }: { kind: string; message: string; onRetry(): void; onEnd(): void }) {
  const title = kind === 'audio' ? 'NO SOUND' : kind === 'asset' ? 'SONG UNAVAILABLE' : kind === 'save' ? 'SAVE PROBLEM' : 'SOMETHING WENT WRONG';
  return (
    <main className="center" data-testid="screen-error" data-kind={kind}>
      <div className="panel">
        <h1 className="display title">{title}</h1>
        <p>{message}</p>
        <div className="actions">
          <button className="btn ghost" onClick={onEnd} data-testid="error-end">END</button>
          <button className="btn" onClick={onRetry} autoFocus data-testid="error-retry">TRY AGAIN</button>
        </div>
      </div>
    </main>
  );
}

export interface OperatorChoice { label: string; onChoose(): Promise<void>; primary?: boolean; testId: string }

/** Operator decisions are not password protected: the choices are shown straight away. */
export function OperatorScreen({ title, body, choices, footer }: {
  title: string; body: string; choices: OperatorChoice[]; footer?: ReactNode;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="center" data-testid="screen-operator">
      <div className="panel">
        <h1 className="display title">{title}</h1>
        <p data-testid="operator-body">{body}</p>
        <div className="choice-list">
          {choices.map((c) => (
            <button key={c.label} className={`btn ${c.primary ? '' : 'secondary'}`} disabled={busy} data-testid={c.testId} onClick={async () => {
              setBusy(true);
              setMsg(null);
              try { await c.onChoose(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
            }}>{c.label}</button>
          ))}
        </div>
        {msg && <p className="warn" role="alert">{msg}</p>}
        {footer}
      </div>
    </main>
  );
}
