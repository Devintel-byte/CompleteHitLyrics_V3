import { useCallback, useEffect, useState } from 'react';
import { Medal, Trophy } from '@phosphor-icons/react';
import type { BoardApi, BoardBoot, LeaderboardView } from '@shared/ipc';
import { useTheme } from '../lib/use-theme';
import { BRAND } from '../lib/brand';

const board = (): BoardApi => (window as unknown as { cthBoard: BoardApi }).cthBoard;

/**
 * The public-facing leaderboard screen. A display only: no controls, never takes focus, and it
 * refreshes both on a timer and the moment the main process says a score landed.
 */
export function BoardApp() {
  const [boot, setBoot] = useState<BoardBoot | null>(null);
  const [view, setView] = useState<LeaderboardView | null>(null);
  const [offline, setOffline] = useState(false);

  useTheme(boot?.settings.theme);

  const refresh = useCallback(async () => {
    const [b, v] = await Promise.all([board().boot(), board().board()]);
    if (b.ok) setBoot(b.data);
    if (v.ok) setView(v.data);
    setOffline(!b.ok || !v.ok);
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => board().onChanged(() => void refresh()), [refresh]);

  // Timer refresh as a backstop, in case an event is ever missed.
  const seconds = boot?.settings.screens.leaderboard.refreshSeconds ?? 20;
  useEffect(() => {
    const t = setInterval(() => void refresh(), Math.max(5, seconds) * 1000);
    return () => clearInterval(t);
  }, [refresh, seconds]);

  const entries = view?.entries ?? [];
  const leader = entries[0] ?? null;
  const rest = entries.slice(1);
  // Two columns once the chasing pack gets long, so 20+ places fit without shrinking the type.
  const columns = rest.length > 9 ? 2 : 1;

  return (
    <div className="board-stage" data-testid="board-stage">
      <div className="board-bg" aria-hidden="true">
        {boot?.branding.backgroundUrl && <img src={boot.branding.backgroundUrl} alt="" />}
      </div>

      <header className="board-head">
        <img className="board-logo" src={boot?.branding.logoUrl ?? BRAND.logoOnDark} alt={boot?.branding.logoUrl ? '' : BRAND.eventName} />
        <h1 className="board-title">Leaderboard</h1>
      </header>

      {entries.length === 0 ? (
        <p className="board-empty" data-testid="board-list">Nobody has played yet. The first score goes here.</p>
      ) : (
        <div className="board-body" data-testid="board-list">
          {/* The leader is the story, so it gets the space and the rest run as a list beside it. */}
          {leader && (
            <div className="board-leader" data-testid="board-entry">
              <span className="board-leader-rank"><Trophy size="1em" weight="fill" aria-hidden="true" /> Leading</span>
              <span className="board-leader-name">{leader.nickname}</span>
              <span className="board-leader-score tabular">{leader.score.toLocaleString('en')}</span>
              <span className="board-leader-meta tabular">{leader.correctCount} correct</span>
            </div>
          )}
          {rest.length > 0 && (
            <ol className={`board-list cols-${columns}`}>
              {rest.map((e) => (
                <li key={e.sessionId} className="board-entry" data-testid="board-entry">
                  <span className="board-rank tabular">
                    {e.rank <= 3
                      ? <Medal size="1em" weight="fill" className={`medal-${e.rank}`} aria-hidden="true" />
                      : e.rank}
                  </span>
                  <span className="board-who">{e.nickname}</span>
                  <span className="board-correct tabular">{e.correctCount}</span>
                  <span className="board-score tabular">{e.score.toLocaleString('en')}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      <footer className="board-foot">
        <span className="board-game">{boot?.settings.copy.attractHeading ?? 'Complete the Hit'}</span>
        {offline && <span className="board-warn">Reconnecting</span>}
        <span className="board-sponsor">
          Sponsored by
          <img src={BRAND.sponsorLogo} alt={BRAND.sponsorName} />
        </span>
      </footer>
    </div>
  );
}
