"use client";
import { useEffect, useRef, useState } from 'react';

const PAUSE_KEY = 'eleven-festive-paused';

interface BulbSpec {
  x: number;
  y: number;
  color: string;
  glow: string;
  delay: number;
  dur: number;
  size: number;
}

/** Розраховує елегантну дугу гірлянди з 21 теплим золотисто-перлинним вогником. */
const GARLAND_BULBS: BulbSpec[] = (() => {
  const palette = [
    { color: '#FFF6D8', glow: 'rgba(255, 240, 190, 0.72)' },
    { color: '#F5CE6B', glow: 'rgba(245, 206, 107, 0.75)' },
    { color: '#FFB86B', glow: 'rgba(255, 184, 107, 0.70)' },
    { color: '#FCE5B6', glow: 'rgba(252, 229, 182, 0.68)' },
    { color: '#E8B659', glow: 'rgba(232, 182, 89, 0.72)' },
  ];

  // 4 м'які провисання на ширину 1440px (кожне 360px)
  const list: BulbSpec[] = [];
  const count = 21;
  for (let i = 0; i < count; i++) {
    const x = 36 + (i * (1440 - 72)) / (count - 1);
    const localT = (x % 360) / 360;
    // Квадратична дуга провисання дроту: y = 8 у піках, до 42 у нижній точці
    const y = 8 + 4 * 34 * localT * (1 - localT);
    const p = palette[i % palette.length];
    list.push({
      x: Math.round(x * 10) / 10,
      y: Math.round(y * 10) / 10,
      color: p.color,
      glow: p.glow,
      delay: ((i * 0.43) % 4.2),
      dur: 3.6 + ((i * 0.71) % 2.6),
      size: i % 3 === 0 ? 5.2 : 4.2,
    });
  }
  return list;
})();

export function useFestivePaused() {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const sync = () => {
      try {
        setPaused(localStorage.getItem(PAUSE_KEY) === 'true');
      } catch {
        setPaused(false);
      }
    };
    sync();
    window.addEventListener('eleven-festive-toggle', sync);
    return () => window.removeEventListener('eleven-festive-toggle', sync);
  }, []);

  const toggle = () => {
    setPaused((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PAUSE_KEY, String(next));
      } catch {}
      window.dispatchEvent(new Event('eleven-festive-toggle'));
      return next;
    });
  };

  return { paused, toggle };
}

/**
 * Новорічна атмосфера Eleven Barbershop:
 * 1) Делікатна тепла золотиста гірлянда вздовж верхнього краю.
 * 2) Багатошаровий м'який снігопад із легким боке на <canvas>.
 * Повністю поважає prefers-reduced-motion та кнопку паузи у шапці (WCAG 2.2.2).
 */
export function FestiveEffects({ enabled = true }: { enabled?: boolean }) {
  const { paused } = useFestivePaused();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reduced = mq.matches;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    interface Flake {
      x: number;
      y: number;
      r: number;
      vy: number;
      vx: number;
      phase: number;
      sway: number;
      alpha: number;
      gold: boolean;
      bokeh: boolean;
    }

    const total = width < 640 ? 44 : 82;
    const flakes: Flake[] = Array.from({ length: total }, (_, i) => {
      const tier = i % 10;
      const bokeh = tier === 0;
      const gold = tier === 1 || tier === 6;
      const r = bokeh ? 3.8 + Math.random() * 3.2 : tier < 4 ? 0.9 + Math.random() * 1.1 : 1.7 + Math.random() * 1.6;
      return {
        x: Math.random() * width,
        y: Math.random() * height,
        r,
        vy: bokeh ? 0.28 + Math.random() * 0.25 : 0.35 + r * 0.26,
        vx: -0.15 + Math.random() * 0.3,
        phase: Math.random() * Math.PI * 2,
        sway: 0.25 + Math.random() * 0.55,
        alpha: bokeh ? 0.16 + Math.random() * 0.16 : 0.22 + Math.random() * 0.45,
        gold,
        bokeh,
      };
    });

    const drawStaticFrame = () => {
      ctx.clearRect(0, 0, width, height);
      for (const f of flakes) {
        ctx.save();
        if (f.bokeh) {
          const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 2.2);
          grad.addColorStop(0, f.gold ? `rgba(245, 214, 134, ${f.alpha})` : `rgba(255, 250, 240, ${f.alpha})`);
          grad.addColorStop(1, 'rgba(255, 250, 240, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r * 2.2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = f.gold
            ? `rgba(243, 212, 132, ${f.alpha * 0.85})`
            : `rgba(248, 246, 242, ${f.alpha})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    };

    if (paused || reduced) {
      ctx.clearRect(0, 0, width, height);
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();

    const tick = (ts: number) => {
      if (document.hidden || reduced) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min((ts - lastTs) / 16.667, 2.4);
      lastTs = ts;

      for (const f of flakes) {
        f.phase += 0.012 * dt;
        f.y += f.vy * dt;
        f.x += (f.vx + Math.sin(f.phase) * f.sway) * dt;

        if (f.y > height + 14) {
          f.y = -14;
          f.x = Math.random() * width;
        }
        if (f.x > width + 14) f.x = -14;
        if (f.x < -14) f.x = width + 14;
      }

      drawStaticFrame();
      rafId = requestAnimationFrame(tick);
    };

    const onMq = (e: MediaQueryListEvent) => {
      reduced = e.matches;
      if (reduced) ctx.clearRect(0, 0, width, height);
    };
    mq.addEventListener?.('change', onMq);
    window.addEventListener('resize', resize);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      mq.removeEventListener?.('change', onMq);
    };
  }, [enabled, paused]);

  if (!enabled) return null;

  return <canvas ref={canvasRef} className="festive-snow-canvas" aria-hidden="true" />;
}

/**
 * Делікатна тепла золотиста гірлянда, що звисає з нижнього краю шапки —
 * ніколи не перекриває навігацію та логотип на жодному розмірі екрана.
 */
export function FestiveGarland({ enabled = true }: { enabled?: boolean }) {
  const { paused } = useFestivePaused();
  if (!enabled) return null;

  return (
    <div className={`festive-garland ${paused ? 'is-paused' : ''}`} aria-hidden="true">
      <svg
        className="festive-garland-svg"
        viewBox="0 0 1440 76"
        preserveAspectRatio="xMidYMin slice"
        fill="none"
      >
        <defs>
          <radialGradient id="bulbHaloWarm" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFE6A3" stopOpacity="0.85" />
            <stop offset="45%" stopColor="#E6B954" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#E6B954" stopOpacity="0" />
          </radialGradient>
        </defs>

        <path
          d="M0,4 Q180,68 360,4 Q540,68 720,4 Q900,68 1080,4 Q1260,68 1440,4"
          stroke="rgba(218, 182, 102, 0.36)"
          strokeWidth="1.4"
        />
        <path
          d="M0,6 Q180,70 360,6 Q540,70 720,6 Q900,70 1080,6 Q1260,70 1440,6"
          stroke="rgba(18, 15, 11, 0.65)"
          strokeWidth="0.9"
        />

        {[360, 720, 1080].map((px) => (
          <g key={px} transform={`translate(${px}, 6)`} opacity="0.78">
            <path d="M0,-5.5 L1.4,-1.4 L5.5,0 L1.4,1.4 L0,5.5 L-1.4,1.4 L-5.5,0 L-1.4,-1.4 Z" fill="#F5D57E" />
          </g>
        ))}

        {GARLAND_BULBS.map((b, i) => (
          <g
            key={i}
            className="garland-bulb"
            style={{
              ['--twinkle-delay' as any]: `${b.delay}s`,
              ['--twinkle-dur' as any]: `${b.dur}s`,
            }}
          >
            <circle cx={b.x} cy={b.y + 6} r={b.size * 4.4} fill="url(#bulbHaloWarm)" className="garland-halo" />
            <rect x={b.x - 2} y={b.y - 4} width="4" height="5" rx="1" fill="#8C6F32" />
            <ellipse cx={b.x} cy={b.y + 5.5} rx={b.size * 0.85} ry={b.size * 1.15} fill={b.color} />
            <circle cx={b.x} cy={b.y + 5} r={b.size * 0.35} fill="#FFFFFF" opacity="0.9" />
          </g>
        ))}
      </svg>
    </div>
  );
}
