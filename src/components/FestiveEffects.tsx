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

/** 6 плавних провисань гірлянди по 320px на ширину 1920px — ідеально від краю до краю без обрізань. */
const SWAG_COUNT = 6;
const SWAG_WIDTH = 320;
const GARLAND_WIDTH = SWAG_COUNT * SWAG_WIDTH; // 1920
const PEAK_Y = 8;
const CTRL_Y = 80; // Фактичний прогин у нижній точці t=0.5: PEAK_Y + 0.5*(CTRL_Y - PEAK_Y) = 44

const GARLAND_BULBS: BulbSpec[] = (() => {
  const palette = [
    { color: '#FFF7DF', glow: 'rgba(255, 240, 190, 0.78)' },
    { color: '#F5CE6B', glow: 'rgba(245, 206, 107, 0.78)' },
    { color: '#FFB86B', glow: 'rgba(255, 184, 107, 0.74)' },
    { color: '#FCE5B6', glow: 'rgba(252, 229, 182, 0.72)' },
    { color: '#E8B659', glow: 'rgba(232, 182, 89, 0.76)' },
  ];

  // По 5 лампочок на кожну дугу (рівномірно по t = 0.14, 0.32, 0.50, 0.68, 0.86)
  const ts = [0.14, 0.32, 0.5, 0.68, 0.86];
  const list: BulbSpec[] = [];
  let idx = 0;

  for (let s = 0; s < SWAG_COUNT; s++) {
    const startX = s * SWAG_WIDTH;
    for (const t of ts) {
      const x = startX + t * SWAG_WIDTH;
      // Точна формула квадратичної кривої Безьє B(t) для Q(startX+160, CTRL_Y)
      const y = PEAK_Y + 2 * t * (1 - t) * (CTRL_Y - PEAK_Y);
      const p = palette[idx % palette.length];
      list.push({
        x: Math.round(x * 10) / 10,
        y: Math.round(y * 10) / 10,
        color: p.color,
        glow: p.glow,
        delay: (idx * 0.37) % 4.2,
        dur: 3.6 + ((idx * 0.67) % 2.5),
        size: t === 0.5 ? 5.0 : 4.2,
      });
      idx += 1;
    }
  }
  return list;
})();

const GARLAND_PATH_MAIN = Array.from({ length: SWAG_COUNT }, (_, s) => {
  const x0 = s * SWAG_WIDTH;
  const xc = x0 + SWAG_WIDTH / 2;
  const x1 = x0 + SWAG_WIDTH;
  return `${s === 0 ? `M${x0},${PEAK_Y}` : ''} Q${xc},${CTRL_Y} ${x1},${PEAK_Y}`;
}).join(' ');

const GARLAND_PATH_SHADOW = Array.from({ length: SWAG_COUNT }, (_, s) => {
  const x0 = s * SWAG_WIDTH;
  const xc = x0 + SWAG_WIDTH / 2;
  const x1 = x0 + SWAG_WIDTH;
  return `${s === 0 ? `M${x0},${PEAK_Y + 2}` : ''} Q${xc},${CTRL_Y + 2} ${x1},${PEAK_Y + 2}`;
}).join(' ');

const GARLAND_PEAKS = Array.from({ length: SWAG_COUNT - 1 }, (_, i) => (i + 1) * SWAG_WIDTH);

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
        viewBox={`0 0 ${GARLAND_WIDTH} 112`}
        preserveAspectRatio="xMidYMin slice"
        fill="none"
      >
        <defs>
          <radialGradient id="bulbHaloWarm" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFE8A8" stopOpacity="0.88" />
            <stop offset="40%" stopColor="#E6B954" stopOpacity="0.30" />
            <stop offset="100%" stopColor="#E6B954" stopOpacity="0" />
          </radialGradient>
        </defs>

        <path d={GARLAND_PATH_MAIN} stroke="rgba(222, 188, 108, 0.42)" strokeWidth="1.5" />
        <path d={GARLAND_PATH_SHADOW} stroke="rgba(16, 13, 9, 0.65)" strokeWidth="1" />

        {GARLAND_PEAKS.map((px) => (
          <g key={px} transform={`translate(${px}, ${PEAK_Y})`} opacity="0.82">
            <path d="M0,-6 L1.5,-1.5 L6,0 L1.5,1.5 L0,6 L-1.5,1.5 L-6,0 L-1.5,-1.5 Z" fill="#F5D57E" />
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
            {/* М'яке радіальне сяйво — 100% всередині viewBox, без обрізань */}
            <circle cx={b.x} cy={b.y + 11} r={b.size * 4.5} fill="url(#bulbHaloWarm)" className="garland-halo" />
            {/* Короткий підвіс і латунний цоколь */}
            <line x1={b.x} y1={b.y} x2={b.x} y2={b.y + 3} stroke="#A88844" strokeWidth="1.2" />
            <rect x={b.x - 2.1} y={b.y + 2.5} width="4.2" height="4.4" rx="1" fill="#8C6F32" />
            {/* Тепла скляна лампочка */}
            <ellipse cx={b.x} cy={b.y + 11.5} rx={b.size * 0.88} ry={b.size * 1.2} fill={b.color} />
            <circle cx={b.x} cy={b.y + 10.5} r={b.size * 0.36} fill="#FFFFFF" opacity="0.92" />
          </g>
        ))}
      </svg>
    </div>
  );
}
