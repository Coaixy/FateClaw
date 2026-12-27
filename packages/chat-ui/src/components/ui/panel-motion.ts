'use client';

import {
  useCallback,
  useLayoutEffect,
  useRef,
  type RefObject,
  type PointerEvent,
} from 'react';
import { flushSync } from 'react-dom';

type Edge = 'left' | 'bottom';
export const reducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// A short flick and a deliberate long drag should both work. Reversing a
// gesture just before release should never count as a flick.
export function shouldDismiss(distance: number, size: number, speed: number) {
  return distance > Math.min(size * 0.3, 160) || (distance > 28 && speed > 0.6);
}

export function usePanelDismiss(
  ref: RefObject<HTMLElement | null>,
  edge: Edge,
  onClose: () => void,
  enabled = true,
) {
  const drag = useRef<{
    id: number;
    start: number;
    cross: number;
    last: number;
    at: number;
    velocity: number;
    moving: boolean;
  } | null>(null);
  const exit = useRef<Animation | null>(null);
  const left = edge === 'left';
  useLayoutEffect(() => {
    const panel = ref.current;
    return () => {
      drag.current = null;
      exit.current?.cancel();
      exit.current = null;
      if (panel) {
        panel.style.removeProperty('translate');
        delete panel.dataset.closing;
      }
    };
  }, [enabled, ref]);

  const dismiss = useCallback(() => {
    const panel = ref.current;
    if (!panel || !enabled || exit.current) return;
    if (!panel.animate || reducedMotion()) {
      panel.style.removeProperty('translate');
      onClose();
      return;
    }
    const floating = !left && matchMedia('(min-width: 768px)').matches;
    // Interrupt the phone's slide-in at its current position. A drag adds
    // an independent translate, which should settle as the sheet leaves.
    const from =
      !left && !floating
        ? { transform: getComputedStyle(panel).transform }
        : {};
    const to = floating
      ? { opacity: 0, translate: '0 12px', scale: '.98' }
      : left
        ? { translate: '-100% 0' }
        : { transform: 'translateY(102%)', translate: '0 0' };
    panel.dataset.closing = '';
    const animation = panel.animate([from, to], {
      duration: 210,
      easing: 'cubic-bezier(.4,0,.75,.35)',
      fill: 'forwards',
    });
    exit.current = animation;
    animation.onfinish = () => {
      if (exit.current !== animation) return;
      exit.current = null;
      // Keep the final frame until React has committed the close. Releasing
      // it first flashes the open panel for one frame before unmount.
      flushSync(onClose);
      animation.cancel();
      delete panel.dataset.closing;
      panel.style.removeProperty('translate');
    };
  }, [enabled, left, onClose, ref]);

  function point(e: PointerEvent<HTMLElement>) {
    return left ? -e.clientX : e.clientY;
  }
  function reset() {
    const panel = ref.current;
    drag.current = null;
    if (!panel || !panel.style.translate) return;
    const from = panel.style.translate;
    panel.style.removeProperty('translate');
    if (!reducedMotion())
      panel.animate?.([{ translate: from }, { translate: '0 0' }], {
        duration: 290,
        easing: 'cubic-bezier(.2,.95,.25,1.1)',
      });
  }
  const gesture = {
    onPointerDown(e: PointerEvent<HTMLElement>) {
      if (
        !enabled ||
        exit.current ||
        !e.isPrimary ||
        e.pointerType === 'mouse' ||
        (!left && matchMedia('(min-width: 768px)').matches) ||
        (e.target as Element).closest('input,textarea,select,[contenteditable]')
      )
        return;
      const pos = point(e);
      drag.current = {
        id: e.pointerId,
        start: pos,
        cross: left ? e.clientY : e.clientX,
        last: pos,
        at: e.timeStamp,
        velocity: 0,
        moving: false,
      };
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const d = drag.current,
        panel = ref.current;
      if (!panel || !d || d.id !== e.pointerId) return;
      const pos = point(e),
        distance = pos - d.start;
      if (!d.moving) {
        const lateral = Math.abs((left ? e.clientY : e.clientX) - d.cross);
        if (lateral > 8 && lateral > distance) {
          drag.current = null;
          return;
        }
        if (distance < 8) return;
        d.moving = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      d.velocity = (pos - d.last) / Math.max(1, e.timeStamp - d.at);
      d.last = pos;
      d.at = e.timeStamp;
      const shift = Math.max(0, distance);
      panel.style.translate = left ? -shift + 'px 0' : '0 ' + shift + 'px';
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const d = drag.current,
        panel = ref.current;
      if (!d || d.id !== e.pointerId || !panel) return;
      drag.current = null;
      if (!d.moving) return;
      const size = left ? panel.offsetWidth : panel.offsetHeight;
      if (
        shouldDismiss(
          point(e) - d.start,
          size,
          e.timeStamp - d.at < 90 ? d.velocity : 0,
        )
      )
        dismiss();
      else reset();
    },
    onPointerCancel: reset,
  };
  return { dismiss, gesture };
}

// Resize the actual sheet between steps so the title and footer stay legible.
// Ordinary typing, scrolling and keyboard resizes are intentionally immediate.
export function useSheetStep(
  panelRef: RefObject<HTMLElement | null>,
  bodyRef: RefObject<HTMLElement | null>,
  open: boolean,
  stepKey?: string,
  depth = 0,
) {
  const previous = useRef<{
    key: string;
    depth: number;
    height: number;
  } | null>(null);
  useLayoutEffect(() => {
    const panel = panelRef.current,
      body = bodyRef.current;
    if (!open || !panel || !body || !stepKey) {
      previous.current = null;
      return;
    }
    const from = previous.current;
    const to = { key: stepKey, depth, height: panel.offsetHeight };
    previous.current = to;
    const transitions: Animation[] = [];
    if (from && from.key !== stepKey && panel.animate && !reducedMotion()) {
      const ease = 'cubic-bezier(.22,.78,.22,1)';
      if (
        matchMedia('(max-width: 767px)').matches &&
        from.height !== to.height
      ) {
        transitions.push(
          panel.animate(
            [
              { height: from.height + 'px', maxHeight: from.height + 'px' },
              { height: to.height + 'px', maxHeight: to.height + 'px' },
            ],
            { duration: 330, easing: ease },
          ),
        );
      }
      transitions.push(
        body.animate(
          [
            {
              opacity: 0,
              transform:
                'translateX(' + (depth < from.depth ? -24 : 24) + 'px)',
            },
            { opacity: 1, transform: 'translateX(0px)' },
          ],
          { duration: 270, easing: ease },
        ),
      );
    }
    const resize = new ResizeObserver(() => {
      to.height = panel.offsetHeight;
    });
    resize.observe(panel);
    return () => {
      resize.disconnect();
      transitions.forEach((animation) => animation.cancel());
    };
  }, [open, stepKey, depth, panelRef, bodyRef]);
}
