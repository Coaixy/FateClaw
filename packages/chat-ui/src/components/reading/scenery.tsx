'use client';

import { memo, useEffect, useRef } from 'react';
import { boat, dial, lake, landscape, parchment, rng, sky } from './painting';

export const paintings = ['mountain', 'bridge', 'bamboo'] as const;
type Scene =
  (typeof paintings)[number] | 'lake' | 'sky' | 'boat' | 'dial' | 'paper';

export const Scenery = memo(function Scenery({
  scene,
  active = 0,
  animate = false,
}: {
  scene: Scene;
  active?: number;
  animate?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const g = canvas.getContext('2d');
    if (!g) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    const duration = scene === 'boat' ? 2300 : scene === 'dial' ? 2010 : 0;
    // Stop the clock when hidden. Returning to the conversation paints the
    // finished frame rather than restarting the reveal.
    const start = performance.now();
    let frame = 0,
      visible = false,
      w = 0,
      h = 0,
      dark = false,
      finished =
        !animate ||
        !duration ||
        reduced.matches ||
        document.hidden ||
        (scene === 'boat' && !canvas.closest('[data-reveal]'));
    function draw(now: number) {
      if (!g || !canvas || !visible || !w || !h) return;
      const t = finished
        ? 1
        : Math.min(1, Math.max(0, (now - start) / duration));
      g.clearRect(0, 0, w, h);
      switch (scene) {
        case 'sky':
          sky(g, w, h, rng(13557));
          break;
        case 'paper':
          parchment(g, w, h, dark, rng(71375));
          break;
        case 'lake':
          lake(g, w, h, dark, rng(7385));
          break;
        case 'boat':
          boat(g, w, h, dark, t);
          break;
        case 'dial': {
          const radius = Math.min(w / 2 - 9, h / 2 - 12, 162);
          dial(g, w / 2, h / 2, radius, t, active, Math.sin(t * Math.PI));
          break;
        }
        default: {
          const type = paintings.indexOf(scene);
          landscape(g, w, h, dark, type, rng(177 + type * 491));
        }
      }
      if (t < 1) frame = requestAnimationFrame(draw);
      else finished = true;
    }
    function fit(force = false) {
      if (!canvas || !g || !visible) return;
      const nextDark = getComputedStyle(canvas).colorScheme === 'dark';
      const width = canvas.clientWidth,
        height = canvas.clientHeight;
      if (
        !width ||
        !height ||
        (!force && w === width && h === height && dark === nextDark)
      )
        return;
      w = width;
      h = height;
      dark = nextDark;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      cancelAnimationFrame(frame);
      draw(performance.now());
    }
    const resize = new ResizeObserver(() => fit());
    const palette = new MutationObserver(() => fit());
    const refresh = () => fit();
    const motion = () => {
      if (reduced.matches || document.hidden) {
        finished = true;
        cancelAnimationFrame(frame);
        draw(performance.now());
      }
    };
    const enter = (next: boolean) => {
      if (!canvas || next === visible) return;
      visible = next;
      if (next) {
        resize.observe(canvas);
        palette.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ['class', 'data-theme'],
        });
        fit(true);
      } else {
        // Release large backing stores in a long conversation.
        finished = true;
        cancelAnimationFrame(frame);
        resize.disconnect();
        palette.disconnect();
        canvas.width = canvas.height = 1;
      }
    };
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => enter(entries[0].isIntersecting),
            {
              root: canvas.closest('[data-artifact-viewport]'),
              rootMargin: '650px 0px',
            },
          );
    if (observer) observer.observe(canvas);
    else enter(true);
    scheme.addEventListener('change', refresh);
    reduced.addEventListener('change', motion);
    document.addEventListener('visibilitychange', motion);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      resize.disconnect();
      palette.disconnect();
      scheme.removeEventListener('change', refresh);
      reduced.removeEventListener('change', motion);
      document.removeEventListener('visibilitychange', motion);
    };
  }, [scene, active, animate]);
  return (
    <canvas
      aria-hidden="true"
      ref={ref}
      width={1}
      height={1}
      className="lf-painting"
      data-scene={scene}
    />
  );
});
