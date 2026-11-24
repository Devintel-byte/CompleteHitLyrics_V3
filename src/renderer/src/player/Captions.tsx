import { useEffect, useRef, useState } from 'react';
import { cueAt, type Cue } from '@shared/srt';

/**
 * The caption line along the bottom of the listening and reveal screens.
 *
 * It only ever renders from the cue list it is handed. The main process has already clamped the
 * listening list at the cut point, so there is nothing here that could reveal the missing lyric even
 * if the timer over-ran.
 */
export function Captions({ cues, startedAt, fontScale, bottomOffset, testId = 'captions' }: {
  cues: Cue[];
  /** performance.now() value for the moment audio started on this screen, or null to hold at 0. */
  startedAt: number | null;
  fontScale: number;
  bottomOffset: number;
  testId?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const last = useRef<string | null>(null);

  useEffect(() => {
    if (cues.length === 0) {
      setText(null);
      return;
    }
    let frame = 0;
    const tick = () => {
      const elapsed = startedAt === null ? 0 : performance.now() - startedAt;
      const next = cueAt(cues, elapsed)?.text ?? null;
      if (next !== last.current) {
        last.current = next;
        setText(next);
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [cues, startedAt]);

  if (cues.length === 0) return null;
  return (
    <div
      className="caption-bar"
      style={{ '--caption-scale': fontScale, '--caption-bottom': bottomOffset } as React.CSSProperties}
      data-testid={testId}
      aria-live="off"
    >
      {text && (
        <p className="caption-text" key={text} data-testid={`${testId}-text`}>
          {text.split('\n').map((line, i) => <span key={i}>{line}</span>)}
        </p>
      )}
    </div>
  );
}
