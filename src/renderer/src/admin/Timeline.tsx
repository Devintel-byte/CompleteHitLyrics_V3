import { useEffect, useRef, useState } from 'react';
import { Play, Square } from '@phosphor-icons/react';
import { formatMs, parseTimestamp } from '@shared/timing';
import { Button, Field, TextInput, cx } from './ui';

type MarkerKey = 'listeningStartMs' | 'cutMs' | 'revealEndMs';
const MARKERS: { key: MarkerKey; label: string; color: string }[] = [
  { key: 'listeningStartMs', label: 'Listening start', color: '#38bdf8' },
  { key: 'cutMs', label: 'Cut point', color: '#fbbf24' },
  { key: 'revealEndMs', label: 'Reveal end', color: '#34d399' },
];

export type Markers = Record<MarkerKey, number | null>;

/** Peaks for drawing; computed once per decoded buffer. */
function computePeaks(buffer: AudioBuffer, buckets: number): Float32Array {
  const data = buffer.getChannelData(0);
  const peaks = new Float32Array(buckets);
  const size = Math.max(1, Math.floor(data.length / buckets));
  for (let b = 0; b < buckets; b++) {
    let max = 0;
    for (let i = b * size, end = Math.min(data.length, i + size); i < end; i += 4) max = Math.max(max, Math.abs(data[i]!));
    peaks[b] = max;
  }
  return peaks;
}

let sharedCtx: AudioContext | null = null;
const ctx = () => (sharedCtx ??= new AudioContext());

export function Timeline({ url, durationMs, markers, onChange, disabled }: { url: string; durationMs: number; markers: Markers; onChange(m: Markers): void; disabled?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const [peaks, setPeaks] = useState<Float32Array | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [active, setActive] = useState<MarkerKey>('cutMs');
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [view, setView] = useState({ from: 0, to: durationMs });
  const src = useRef<AudioBufferSourceNode | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    let cancelled = false;
    setBuffer(null);
    setLoadError(null);
    setView({ from: 0, to: durationMs });
    (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Audio file missing (${res.status})`);
        const b = await ctx().decodeAudioData(await res.arrayBuffer());
        if (!cancelled) { setBuffer(b); setPeaks(computePeaks(b, 4000)); }
      } catch (e) {
        if (!cancelled) setLoadError(`This audio cannot be decoded: ${(e as Error).message}`);
      }
    })();
    return () => { cancelled = true; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  // Draw waveform, markers and playhead.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth, h = c.clientHeight;
    c.width = w * dpr; c.height = h * dpr;
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.fillStyle = '#09090b';
    g.fillRect(0, 0, w, h);
    const span = view.to - view.from;
    const x = (ms: number) => ((ms - view.from) / span) * w;
    const { listeningStartMs: s, cutMs: cut, revealEndMs: r } = markers;
    if (s !== null && cut !== null) { g.fillStyle = 'rgba(56,189,248,0.12)'; g.fillRect(x(s), 0, x(cut) - x(s), h); }
    if (cut !== null && r !== null) { g.fillStyle = 'rgba(52,211,153,0.12)'; g.fillRect(x(cut), 0, x(r) - x(cut), h); }
    if (peaks) {
      g.fillStyle = '#a1a1aa';
      for (let px = 0; px < w; px++) {
        const ms = view.from + (px / w) * span;
        const idx = Math.floor((ms / durationMs) * peaks.length);
        const p = peaks[Math.min(peaks.length - 1, Math.max(0, idx))] ?? 0;
        const bar = Math.max(1, p * (h * 0.9));
        g.fillRect(px, (h - bar) / 2, 1, bar);
      }
    }
    for (const m of MARKERS) {
      const v = markers[m.key];
      if (v === null) continue;
      g.fillStyle = m.color;
      g.fillRect(x(v) - 1.5, 0, 3, h);
      g.font = 'bold 11px sans-serif';
      g.fillText(m.label, Math.min(w - 90, x(v) + 4), m.key === 'cutMs' ? 28 : m.key === 'revealEndMs' ? 42 : 14);
    }
    if (playhead !== null) { g.fillStyle = '#f43f5e'; g.fillRect(x(playhead) - 1, 0, 2, h); }
  }, [peaks, markers, playhead, view, durationMs]);

  function stop() {
    cancelAnimationFrame(raf.current);
    if (src.current) { src.current.onended = null; try { src.current.stop(); } catch { /* */ } src.current.disconnect(); src.current = null; }
    setPlayhead(null);
  }

  async function play(fromMs: number, toMs: number) {
    stop();
    if (!buffer || toMs <= fromMs) return;
    const ac = ctx();
    await ac.resume();
    const node = ac.createBufferSource();
    node.buffer = buffer;
    node.connect(ac.destination);
    const startAt = ac.currentTime + 0.02;
    node.start(startAt, fromMs / 1000, (toMs - fromMs) / 1000);
    node.onended = () => stop();
    src.current = node;
    const tick = () => {
      setPlayhead(fromMs + Math.max(0, ac.currentTime - startAt) * 1000);
      raf.current = requestAnimationFrame(tick);
    };
    tick();
  }

  const set = (key: MarkerKey, v: number | null) => onChange({ ...markers, [key]: v === null ? null : Math.max(0, Math.min(durationMs, Math.round(v))) });

  const onCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    set(active, view.from + ((e.clientX - rect.left) / rect.width) * (view.to - view.from));
  };

  const zoomAround = (factor: number) => {
    const center = markers[active] ?? (view.from + view.to) / 2;
    const span = Math.max(500, Math.min(durationMs, (view.to - view.from) * factor));
    const from = Math.max(0, Math.min(durationMs - span, center - span / 2));
    setView({ from, to: from + span });
  };

  const { listeningStartMs: s, cutMs: cut, revealEndMs: r } = markers;
  return (
    <div className="flex flex-col gap-3" data-testid="timeline">
      {loadError && <p className="font-bold text-bad" role="alert">{loadError}</p>}
      <canvas ref={canvas} onClick={onCanvasClick} className={cx('h-40 w-full rounded-[0.3rem] border border-line', !disabled && 'cursor-crosshair')}
        aria-label="Waveform. Click to place the selected marker." />
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-faint">
        <span>View {formatMs(view.from)}–{formatMs(view.to)} of {formatMs(durationMs)}</span>
        <Button variant="secondary" onClick={() => zoomAround(0.5)}>Zoom in</Button>
        <Button variant="secondary" onClick={() => zoomAround(2)}>Zoom out</Button>
        <Button variant="ghost" onClick={() => setView({ from: 0, to: durationMs })}>Fit</Button>
        <span className="ml-auto">Click the waveform to place the selected marker; type exact values below.</span>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {MARKERS.map((m) => (
          <MarkerInput key={m.key} label={m.label} color={m.color} value={markers[m.key]} selected={active === m.key} disabled={disabled}
            onSelect={() => setActive(m.key)} onChange={(v) => set(m.key, v)} onPlayFrom={() => markers[m.key] !== null && play(markers[m.key]!, durationMs)} testId={m.key} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!buffer || s === null || cut === null} onClick={() => play(s!, cut!)} data-testid="preview-listening"><Play size={16} /> Preview listening</Button>
        <Button variant="secondary" disabled={!buffer || cut === null || r === null} onClick={() => play(cut!, r!)} data-testid="preview-reveal"><Play size={16} /> Preview reveal</Button>
        <Button variant="secondary" disabled={!buffer || s === null || r === null} onClick={async () => {
          // Full round: listening, then a pause for the answer window, then the reveal.
          if (s === null || cut === null || r === null) return;
          await play(s, cut);
          const node = src.current;
          if (node) node.onended = () => { setTimeout(() => void play(cut, r), 1500); };
        }} data-testid="preview-round"><Play size={16} /> Preview full round</Button>
        <Button variant="secondary" disabled={!buffer} onClick={() => play(0, durationMs)}><Play size={16} /> Play all</Button>
        <Button variant="ghost" onClick={stop}><Square size={16} /> Stop</Button>
      </div>
    </div>
  );
}

function MarkerInput({ label, color, value, selected, disabled, onSelect, onChange, onPlayFrom, testId }: {
  label: string; color: string; value: number | null; selected: boolean; disabled?: boolean; onSelect(): void; onChange(v: number | null): void; onPlayFrom(): void; testId: string;
}) {
  const [text, setText] = useState(value === null ? '' : formatMs(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setText(value === null ? '' : formatMs(value)); setBad(false); }, [value]);
  const commit = () => {
    if (!text.trim()) return onChange(null);
    const ms = parseTimestamp(text);
    if (ms === null) setBad(true);
    else onChange(ms);
  };
  return (
    <div className={cx('rounded-[0.3rem] border-2 p-3', selected ? 'border-line-strong' : 'border-line')} onClick={onSelect}>
      <Field label={label} hint="m:ss.mmm or seconds" error={bad ? 'Use m:ss.mmm or seconds' : null}>
        <div className="flex items-center gap-2">
          <span className="h-4 w-4 shrink-0 rounded-full" style={{ background: color }} />
          <TextInput value={text} disabled={disabled} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} data-testid={`marker-${testId}`} />
        </div>
      </Field>
      <div className="mt-2 flex flex-wrap gap-1">
        {[-100, -10, 10, 100].map((d) => (
          <Button key={d} variant="ghost" className="min-h-8 px-2 py-1 text-xs" disabled={disabled || value === null} onClick={() => value !== null && onChange(value + d)}>{d > 0 ? '+' : ''}{d}ms</Button>
        ))}
        <Button variant="ghost" className="min-h-8 px-2 py-1 text-xs" disabled={value === null} onClick={onPlayFrom}> from here</Button>
      </div>
    </div>
  );
}
