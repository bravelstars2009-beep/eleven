"use client";
import { useEffect, useState } from 'react';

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
const CTRL_Y = 80; // Фактичний прогин у нижній точці t=0.5: 44px

const GARLAND_BULBS: BulbSpec[] = (() => {
  const palette = [
    { color: '#FFF7DF', glow: 'rgba(255, 240, 190, 0.78)' },
    { color: '#F5CE6B', glow: 'rgba(245, 206, 107, 0.78)' },
    { color: '#FFB86B', glow: 'rgba(255, 184, 107, 0.74)' },
    { color: '#FCE5B6', glow: 'rgba(252, 229, 182, 0.72)' },
    { color: '#E8B659', glow: 'rgba(232, 182, 89, 0.76)' },
  ];

  const ts = [0.14, 0.32, 0.5, 0.68, 0.86];
  const list: BulbSpec[] = [];
  let idx = 0;

  for (let s = 0; s < SWAG_COUNT; s++) {
    const startX = s * SWAG_WIDTH;
    for (const t of ts) {
      const x = startX + t * SWAG_WIDTH;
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

interface SnowParticle {
  id: number;
  left: number;
  size: number;
  kind: 'dot' | 'crystal' | 'gold';
  fallDur: number;
  fallDelay: number;
  swayDur: number;
  swayX: number;
  opacity: number;
  mobileVisible: boolean;
}

/** Детермінований генератор сніжинок (0 розбіжностей SSR/CSR, плавний GPU-композитинг на iOS Safari). */
const SNOW_PARTICLES: SnowParticle[] = Array.from({ length: 44 }, (_, i) => {
  const h1 = ((i * 73 + 19) % 100) / 100;
  const h2 = ((i * 41 + 31) % 100) / 100;
  const h3 = ((i * 29 + 13) % 100) / 100;

  const kind: SnowParticle['kind'] = i % 5 === 0 ? 'crystal' : i % 7 === 0 ? 'gold' : 'dot';
  const size =
    kind === 'crystal'
      ? Math.round(9 + h2 * 7)
      : kind === 'gold'
      ? Math.round(4 + h2 * 5)
      : Math.round(2.5 + h2 * 3.5);

  const fallDur = Math.round((kind === 'crystal' ? 11 + h3 * 9 : 8.5 + h3 * 10) * 10) / 10;
  // Від'ємна затримка — сніжинки вже рівномірно розподілені по екрану з першої мілісекунди
  const fallDelay = -Math.round(h1 * fallDur * 10) / 10;
  const swayDur = Math.round((3.4 + h2 * 3.2) * 10) / 10;
  const swayX = Math.round((i % 2 === 0 ? 1 : -1) * (14 + h3 * 22));
  const opacity =
    kind === 'crystal'
      ? Math.round((0.42 + h2 * 0.34) * 100) / 100
      : kind === 'gold'
      ? Math.round((0.36 + h2 * 0.30) * 100) / 100
      : Math.round((0.38 + h2 * 0.44) * 100) / 100;

  return {
    id: i,
    left: Math.round(((i * 2.27 + h1 * 4.5) % 98 + 1) * 10) / 10,
    size,
    kind,
    fallDur,
    fallDelay,
    swayDur,
    swayX,
    opacity,
    mobileVisible: i < 28,
  };
});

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
 * Новорічний снігопад Eleven Barbershop на чистому GPU-композитингу (CSS transform: translate3d).
 * Працює стабільно на всіх iPhone / iOS Safari, Chrome iOS та десктопах —
 * без багів <canvas> при скролі, ресайзі адресної панелі чи режимі енергозбереження.
 */
export function FestiveEffects({ enabled = true }: { enabled?: boolean }) {
  const { paused } = useFestivePaused();

  if (!enabled) return null;

  return (
    <div className={`festive-snow-layer ${paused ? 'is-paused' : ''}`} aria-hidden="true">
      {SNOW_PARTICLES.map((p) => (
        <span
          key={p.id}
          className={`snow-drop ${p.mobileVisible ? '' : 'snow-desktop-only'}`}
          style={{
            left: `${p.left}%`,
            ['--fall-dur' as any]: `${p.fallDur}s`,
            ['--fall-delay' as any]: `${p.fallDelay}s`,
          }}
        >
          <span
            className={`snow-flake snow-${p.kind}`}
            style={{
              width: `${p.size}px`,
              height: `${p.size}px`,
              opacity: p.opacity,
              ['--sway-dur' as any]: `${p.swayDur}s`,
              ['--sway-x' as any]: `${p.swayX}px`,
            }}
          >
            {p.kind === 'crystal' && (
              <svg viewBox="0 0 24 24" width={p.size} height={p.size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1" />
                <path d="m10 4.5 2 2 2-2M10 19.5l2-2 2 2M4.5 10l2 2-2 2M19.5 10l-2 2 2 2" />
              </svg>
            )}
          </span>
        </span>
      ))}
    </div>
  );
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
