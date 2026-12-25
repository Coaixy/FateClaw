'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';

// Keep the paper visible until the first message has come into view. The canvas
// is released afterwards, so a long chat has no ambient animation or redraws.
export function Welcome({ active }: { active: boolean }) {
  const { t, locale } = useI18n();
  const [hour, setHour] = useState<number>();
  const [leaving, setLeaving] = useState(active);
  useEffect(() => {
    if (!active) {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setLeaving(false);
        return;
      }
      const timer = window.setTimeout(() => setLeaving(false), 380);
      return () => clearTimeout(timer);
    }
    setLeaving(true);
    const update = () => setHour(new Date().getHours());
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [active]);
  if (!active && !leaving) return null;
  const greeting =
    hour === undefined
      ? ''
      : t(
          hour < 5 || hour >= 18
            ? 'letfate.evening'
            : hour < 12
              ? 'letfate.morning'
              : 'letfate.afternoon',
        );
  return (
    <div className="lf-intro" aria-hidden={!active}>
      <h1 className="lf-greeting" aria-label={greeting}>
        {locale === 'en'
          ? greeting
          : Array.from(greeting).map((char, i) => (
              <span key={i} style={{ animationDelay: i * 35 + 'ms' }}>
                {char}
              </span>
            ))}
        {greeting && locale !== 'en' && (
          <span className="lf-signature" aria-hidden="true">
            {t('common.appName')}
          </span>
        )}
      </h1>
      <Landscape />
    </div>
  );
}

// Paint the ridges only on resize or a theme change. The boat and birds have
// independent compositor animations, so typing never repaints the landscape.
function Landscape() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => paint(canvas));
    };
    // Avoid repeated high-DPI paint during keyboard and rotation transitions.
    let timer: ReturnType<typeof setTimeout>;
    const size = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(redraw, 100);
    });
    const theme = new MutationObserver(redraw);
    size.observe(canvas);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    redraw();
    return () => {
      clearTimeout(timer);
      size.disconnect();
      theme.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div className="lf-scene" aria-hidden="true">
      <canvas ref={ref} />
      <div className="lf-cloud" />
      <svg className="lf-boat" viewBox="0 0 60 28" fill="currentColor">
        <path d="M4 16Q24 22 56 16L51 21Q36 23 10 21Z" />
        <path d="M30 18Q31 8 38 9Q46 10 47 18Z" opacity=".86" />
        <path
          d="M33 18Q33 11 38 9Q41 13 40 18Z"
          fill="var(--lf-mist)"
          opacity=".7"
        />
        <path d="M16 6L21 3L27 6Z" />
        <circle cx="21" cy="7" r="2" />
        <path d="M19 9L23 9L25 19H18Z" />
        <path
          d="M21 10L13 15M20 10L35 23M12 24H52M21 27H39"
          fill="none"
          stroke="currentColor"
          strokeWidth=".9"
        />
        <path
          className="lf-wake"
          d="M33 24Q40 25 60 23M12 24L0 23"
          fill="none"
          stroke="currentColor"
          strokeWidth=".8"
        />
      </svg>
      <svg
        className="lf-flight"
        viewBox="0 0 115 32"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
      >
        <path d="M1 17q6 0 9 5q2-5 8-7" strokeWidth="1.7" />
        <path d="M45 5q5 0 7 4q3-5 7-5" strokeWidth="1.3" />
        <path d="M94 24q4 0 5 3q2-3 5-4" />
      </svg>
    </div>
  );
}

function paint(canvas: HTMLCanvasElement) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return;
  const d = Math.min(devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * d);
  canvas.height = Math.round(height * d);
  const c = canvas.getContext('2d');
  if (!c) return;
  c.scale(d, d);
  const css = getComputedStyle(canvas);
  const ink = css.color,
    mist = css.getPropertyValue('--lf-mist'),
    red = css.getPropertyValue('--lf-sun'),
    paper = css.getPropertyValue('--color-canvas');
  let seed = 84651;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const stroke = (
    x: number,
    y: number,
    x2: number,
    y2: number,
    a: number,
    th = 1,
    color = ink,
  ) => {
    c.beginPath();
    c.globalAlpha = a;
    c.lineWidth = th;
    c.strokeStyle = color;
    c.moveTo(x, y);
    c.lineTo(x2, y2);
    c.stroke();
  };
  const point = (x: number, y: number, r: number, a: number, col = ink) => {
    c.fillStyle = col;
    c.globalAlpha = a;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  };
  const w = width,
    h = height,
    base = 0.73 * h;
  const crest = (at: number, center: number, wide: number) =>
    Math.exp(-Math.pow((at - center) / wide, 2));
  const handset = w < 768;
  const dx = w * (handset ? 0.726 : 0.784),
    dy = h * (handset ? 0.285 : 0.31),
    r = handset
      ? Math.min(20, w * 0.043, h * 0.05)
      : Math.max(12, Math.min(19, w * 0.02));
  point(dx, dy, r, 0.87, red);
  for (let n = 0; n < 380; n++) {
    const t = rand() * Math.PI * 2,
      rr = r * Math.sqrt(rand());
    point(
      dx + Math.cos(t) * rr,
      dy + Math.sin(t) * rr,
      rand() * 0.55,
      rand() * 0.22,
      paper,
    );
  }
  function noise(len: number, factor: number) {
    const out = new Float32Array(len);
    for (let scale = 70; scale > 0.8; scale /= 2) {
      let v1 = rand() - 0.5,
        v2 = rand() - 0.5,
        last = 0;
      for (let i = 0; i < len; i++) {
        if (i / scale >= last + 1) {
          v1 = v2;
          v2 = rand() - 0.5;
          last++;
        }
        const f = i / scale - last;
        out[i] += ((1 - f) * v1 + f * v2) * Math.pow(scale, 0.67) * factor;
      }
    }
    return out;
  }
  const shore = (
    layer: number,
    fn: (x: number) => number,
    opacity: number,
    tone: string,
    trees: boolean,
  ) => {
    const step = 0.7,
      n = Math.ceil(w / step) + 2,
      ns = noise(n, (0.075 * h) / 20),
      ridge = [];
    const foot = base + layer * h * 0.049;
    for (let i = 0; i < n; i++)
      ridge.push(foot - (h * fn((i * step) / w) + ns[i] * 1.3));
    c.beginPath();
    c.moveTo(0, foot);
    for (let i = 0; i < n; i++) c.lineTo(i * step, Math.min(foot, ridge[i]));
    c.lineTo(w, foot);
    c.closePath();
    const gradient = c.createLinearGradient(0, foot - h * 0.62, 0, foot);
    gradient.addColorStop(0, tone);
    gradient.addColorStop(0.68, tone);
    gradient.addColorStop(1, layer === 3 ? mist : layer === 4 ? tone : paper);
    c.fillStyle = gradient;
    c.globalAlpha = opacity;
    c.fill();
    for (let i = 0; i < n; i++) {
      const x = i * step,
        y = ridge[i];
      if (y >= foot) continue;
      for (let m = 0; m < 4; m++)
        point(
          x,
          y + (foot - y) * rand(),
          0.2 + rand() * 0.9,
          opacity * (0.04 + rand() * 0.19),
          tone,
        );
      if (rand() > 0.87)
        stroke(
          x,
          y,
          x + rand() * 9 - 4,
          y + rand() * (foot - y),
          opacity * 0.13,
          0.65,
          tone,
        );
      if (trees && rand() > 0.64 && y < foot - 2) {
        const ht = (rand() ** 2 * 14 + 2) * (layer === 4 ? 1 : 0.58);
        stroke(x, y + 2, x, y - ht, 0.38, 0.55);
        for (let j = 0; j < 9; j++) {
          const f = rand();
          point(
            x + (rand() - 0.5) * f * ht * 0.48,
            y - ht + f * ht,
            rand() * 1.35 + 0.25,
            opacity * 0.68,
          );
        }
      }
      if (layer >= 2 && rand() > 0.5)
        stroke(
          x,
          foot + rand() * Math.min((foot - y) * 0.8, 18),
          x + rand() * 7,
          foot + rand() * 2,
          0.032,
          1,
        );
    }
  };
  shore(
    0,
    (x) =>
      0.46 * crest(x, 0.04, 0.17) +
      0.18 * crest(x, 0.245, 0.089) +
      0.09 * crest(x, 0.47, 0.15) +
      0.15 * crest(x, 0.69, 0.107) +
      0.49 * crest(x, 0.995, 0.134),
    0.27,
    mist,
    false,
  );
  shore(
    1,
    (x) =>
      0.35 * crest(x, 0.12, 0.142) +
      0.17 * crest(x, 0.31, 0.12) +
      0.055 * crest(x, 0.53, 0.09) +
      0.24 * crest(x, 0.85, 0.15) +
      0.28 * crest(x, 1.07, 0.13),
    0.25,
    ink,
    false,
  );
  shore(
    2,
    (x) =>
      0.44 * crest(x, -0.034, 0.16) +
      0.115 * crest(x, 0.195, 0.12) +
      0.12 * crest(x, 0.73, 0.105) +
      0.29 * crest(x, 0.98, 0.123),
    0.32,
    ink,
    false,
  );
  shore(
    3,
    (x) =>
      0.215 * crest(x, 0.015, 0.089) +
      0.112 * crest(x, 0.14, 0.115) +
      0.24 * crest(x, 1.03, 0.165) -
      0.052,
    0.49,
    ink,
    true,
  );
  shore(
    4,
    (x) => 0.23 * crest(x, -0.07, 0.134) + 0.13 * crest(x, 1.01, 0.075) - 0.055,
    0.64,
    ink,
    true,
  );
  // Short broken brush strokes soften into the foreground water.
  if (handset) {
    for (let i = 0; i < 120; i++) {
      const depth = rand() ** 1.6,
        y = base + depth * h * 0.2;
      const x = dx + (rand() - 0.5) * (r * 2 + depth * 24);
      stroke(x, y, x + rand() * 8, y, 0.14 * (1 - depth), rand() + 0.35, red);
    }
  }
  for (let i = 0; i < w * 0.7; i++) {
    const x = rand() * w,
      y = base + rand() * (h - base);
    stroke(
      x,
      y,
      x + rand() * (y - base) * 0.52 + 2,
      y,
      0.032 + rand() * 0.106,
      0.45 + rand() * 0.7,
    );
  }
}
