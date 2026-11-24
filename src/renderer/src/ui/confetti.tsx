import { useEffect, useRef } from 'react';

/**
 * Lightweight, self-contained canvas confetti. Replaceable: any component with the same props works.
 * Never blocks audio, saving or input; cleans up its animation frame and canvas when finished or unmounted.
 */
export interface ConfettiProps {
  /** Increment to fire one burst. 0 never fires. */
  trigger: number;
  durationMs: number;
  intensity: number; // 1..10
  colors: string[];
  reducedMotion: 'full' | 'burst-small' | 'off';
}

interface Particle { x: number; y: number; vx: number; vy: number; rot: number; vr: number; w: number; h: number; color: string; shape: 0 | 1 }

export function burstParticles(count: number, width: number, height: number, colors: string[], gentle: boolean, rand = Math.random): Particle[] {
  return Array.from({ length: count }, (_, i) => {
    const fromLeft = i % 2 === 0;
    const angle = (fromLeft ? -60 : -120) + (rand() - 0.5) * 50;
    const speed = (gentle ? 4 : 13) + rand() * (gentle ? 3 : 10);
    const rad = (angle * Math.PI) / 180;
    return {
      x: fromLeft ? width * 0.08 : width * 0.92, y: height * 0.85,
      vx: Math.cos(rad) * speed * (width / 1600), vy: Math.sin(rad) * speed * (height / 900),
      rot: rand() * Math.PI, vr: gentle ? 0 : (rand() - 0.5) * 0.4,
      w: 8 + rand() * 10, h: 5 + rand() * 8, color: colors[i % colors.length] ?? '#ffffff', shape: rand() > 0.7 ? 1 : 0,
    };
  });
}

export function Confetti({ trigger, durationMs, intensity, colors, reducedMotion }: ConfettiProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!trigger || reducedMotion === 'off') return;
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth, h = window.innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);
    const gentle = reducedMotion === 'burst-small';
    const particles = burstParticles(gentle ? 14 : Math.round(intensity * 22), w, h, colors, gentle);
    const start = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = now - start;
      ctx.clearRect(0, 0, w, h);
      const fade = Math.max(0, 1 - Math.max(0, t - durationMs * 0.65) / (durationMs * 0.35));
      ctx.globalAlpha = fade;
      for (const p of particles) {
        p.vy += gentle ? 0.12 : 0.32;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        if (p.shape === 1) {
          ctx.beginPath();
          ctx.arc(0, 0, p.h / 2, 0, Math.PI * 2);
          ctx.fill();
        } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (t < durationMs) frame = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
  }, [trigger, durationMs, intensity, colors, reducedMotion]);
  return <canvas ref={ref} className="confetti-canvas" aria-hidden="true" data-testid="confetti" data-trigger={trigger} data-mode={reducedMotion} />;
}
