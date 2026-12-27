'use client';

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { MessageDto, ReadingSource } from '@fateclaw/contracts/chat';
import { boardTerms, type ReadingBoard } from './board-data';
import { useI18n } from '../../lib/i18n';

export type Guide = {
  at: number | string;
  from: HTMLElement;
  manual: boolean;
  pair?: boolean;
  quiet?: boolean;
};
type Target = (guide: Guide) => void;

// Per mounted conversation. No cross-window event bus, no model-provided
// selectors. Also prevents replay when the server replaces the streamed row.
export function createThread() {
  const targets = new Map<string, Target>();
  const shown = new Set<string>();
  return {
    register(id: string, target: Target) {
      targets.set(id, target);
      return () => {
        if (targets.get(id) === target) targets.delete(id);
      };
    },
    focus(id: string, guide: Guide) {
      targets.get(id)?.(guide);
    },
    once(key: string) {
      if (shown.has(key)) return false;
      shown.add(key);
      return true;
    },
  };
}
export const ThreadContext = createContext<ReturnType<
  typeof createThread
> | null>(null);
export type BoardBinding = {
  id: string;
  data: ReadingBoard;
  terms: ReturnType<typeof boardTerms>;
};
export type Reading = {
  board?: BoardBinding;
  user?: MessageDto;
  live: boolean;
  requestId: string;
};
export const ReadingContext = createContext<Reading | null>(null);

export function bindReading(
  source: ReadingSource | undefined,
  requestId: string | undefined,
  live: boolean,
  board: BoardBinding | undefined,
  user: MessageDto | undefined,
): Reading | null {
  if (source?.format !== 'ink-v1' || !requestId) return null;
  return {
    requestId,
    live,
    board: board?.id === source.boardMessageId ? board : undefined,
    user:
      user &&
      !user.is_bot_message &&
      !user.metadata?.kind &&
      user.id === source.userMessageId &&
      user.metadata?.request_id === requestId
        ? user
        : undefined,
  };
}

export function reduceMotion() {
  return (
    typeof window === 'undefined' ||
    !window.matchMedia ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// Draw in scroll-content coordinates. A reference outside the viewport is
// followed only on a deliberate press, never because a token arrived.
export function guideTo(
  from: HTMLElement,
  target: HTMLElement,
  manual: boolean,
  ink: boolean,
) {
  const host = target.closest<HTMLElement>('.chat-content');
  if (!host || !from.isConnected || !host.contains(from)) return;
  const viewport = host
    .closest<HTMLElement>('[data-artifact-viewport]')
    ?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
  const a = from.getBoundingClientRect(),
    b = target.getBoundingClientRect();
  const away = b.top < viewport.top + 4 || b.bottom > viewport.bottom - 4;
  const reduce = reduceMotion();
  if (manual && away) {
    const board = target.closest<HTMLElement>('.lf-reading-board');
    const view = host.closest<HTMLElement>('[data-artifact-viewport]');
    const frame = board?.getBoundingClientRect();
    view?.dispatchEvent(
      new CustomEvent('reading-jump', { detail: { hasReturn: !!board } }),
    );
    target.focus?.({ preventScroll: true });
    if (view && frame && b.bottom - frame.top <= view.clientHeight - 10) {
      view.scrollTo({
        top: view.scrollTop + frame.top - viewport.top - 8,
        behavior: 'instant',
      });
    } else target.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  }
  if (reduce || document.hidden) return;
  const color = ink ? 'var(--lf-accent)' : '#e5ba6b';
  target.animate?.(
    [
      { outline: '1px solid ' + color, outlineOffset: '1px' },
      { outline: '2px solid transparent', outlineOffset: '8px' },
    ],
    { duration: 740, delay: away ? 260 : 100, easing: 'ease-out' },
  );
  if (
    away ||
    a.bottom < viewport.top ||
    a.top > viewport.bottom ||
    !a.width ||
    !b.width
  )
    return;
  host.querySelector('.lf-reading-guide')?.remove();
  const frame = host.getBoundingClientRect(),
    x = a.left + a.width / 2 - frame.left,
    y = a.top - frame.top;
  // Anchor to the ink of the original line, not the centre of a
  // full-width button. Limit the overlay to the two visible elements.
  const hit = target.querySelector('.lf-ben')?.getBoundingClientRect() ?? b;
  const tx = hit.left + hit.width * 0.5 - frame.left,
    ty = hit.bottom - frame.top - 1;
  if (y < ty || y - ty > 680) return;
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  const path = document.createElementNS(svgNS, 'path');
  const card = target.closest('.lf-board-art')?.getBoundingClientRect();
  const edge =
    tx > frame.width * 0.5
      ? Math.min(frame.width - 4, (card?.right ?? frame.right) - frame.left + 7)
      : Math.max(4, (card?.left ?? frame.left) - frame.left - 7);
  const mid = card ? card.bottom - frame.top + 7 : (y + ty) / 2;
  const via =
    card && (y - mid > 50 || ((card.width < 590 || ink) && mid - ty > 74));
  const curve = via
    ? `M ${x} ${y} C ${x} ${y - 15} ${edge} ${y - 8} ${edge} ${y - 40}
        L ${edge} ${Math.min(mid - 18, y - 40)} C ${edge} ${ty + 52} ${tx} ${ty + 64} ${tx} ${ty}`
    : `M ${x} ${y} C ${x} ${y - 31} ${tx} ${ty + 50} ${tx} ${ty}`;
  svg.style.top = ty - 8 + 'px';
  svg.style.height = y - ty + 16 + 'px';
  svg.setAttribute('viewBox', `0 ${ty - 8} ${frame.width} ${y - ty + 16}`);
  svg.classList.add('lf-reading-guide');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', curve);
  path.setAttribute('pathLength', '1');
  path.setAttribute('stroke', color);
  const spark = document.createElementNS(svgNS, 'circle');
  spark.setAttribute('r', '2.6');
  spark.setAttribute('fill', color);
  const slide = document.createElementNS(svgNS, 'animateMotion');
  slide.setAttribute('path', curve);
  slide.setAttribute('dur', '.53s');
  slide.setAttribute('fill', 'freeze');
  slide.setAttribute('calcMode', 'spline');
  slide.setAttribute('keyTimes', '0;1');
  slide.setAttribute('keySplines', '.32 .16 .27 .91');
  spark.append(slide);
  svg.append(path, spark);
  // Keep the last message the last child for layout and follow-on-scroll.
  host.insertBefore(svg, host.lastElementChild);
  svg.addEventListener('animationend', (event) => {
    if (event.target === svg) svg.remove();
  });
  window.setTimeout(() => svg.remove(), 1450);
}

export function OriginalText({ message }: { message: MessageDto }) {
  const thread = useContext(ThreadContext);
  const [marking, setMarking] = useState({ quote: '', animated: false });
  const { quote } = marking;
  const mark = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!thread) return;
    let frame = 0;
    const release = thread.register(
      message.id,
      ({ at, manual, from, quiet }) => {
        if (typeof at !== 'string' || !message.content.includes(at)) return;
        setMarking({ quote: at, animated: !quiet });
        cancelAnimationFrame(frame);
        if (quiet) return;
        frame = requestAnimationFrame(() => {
          if (mark.current) guideTo(from, mark.current, manual, true);
        });
      },
    );
    return () => {
      release();
      cancelAnimationFrame(frame);
    };
  }, [thread, message.id, message.content]);
  const i = quote ? message.content.indexOf(quote) : -1;
  return (
    <p className="whitespace-pre-wrap break-words">
      {i < 0 ? (
        message.content
      ) : (
        <>
          {message.content.slice(0, i)}
          <mark
            ref={mark}
            tabIndex={-1}
            className="lf-echo-mark"
            key={quote}
            data-reveal={marking.animated || undefined}
          >
            {quote}
            <svg
              aria-hidden="true"
              viewBox="0 0 60 34"
              preserveAspectRatio="none"
            >
              <path d="M45 4C30 1 2 1 2 18C2 34 43 34 55 26C65 14 51 2 22 5C14 6 8 7 5 11" />
            </svg>
          </mark>
          {message.content.slice(i + quote.length)}
        </>
      )}
    </p>
  );
}

export function resolveTerm(context: Reading, word: string, echo: boolean) {
  if (echo) {
    const user = context.user;
    const len = Array.from(word).length;
    if (
      user &&
      len >= 2 &&
      len <= 12 &&
      word.trim() === word &&
      !word.includes('\n') &&
      user.content.includes(word) &&
      user.content.indexOf(word) === user.content.lastIndexOf(word)
    )
      return { id: user.id, at: word, ink: true };
    return;
  }
  const board = context.board;
  const at = board?.terms.get(word);
  if (board && at !== undefined)
    return {
      id: board.id,
      at,
      ink: board.data.kind === 'cast',
      pair:
        board.data.kind === 'cast' &&
        [
          '世爻',
          '应爻',
          '世在' + board.data.shi,
          '应在' + board.data.ying,
        ].includes(word),
    };
}

export function ReadingTerm({
  children,
  echo = false,
}: {
  children: React.ReactNode;
  echo?: boolean;
}) {
  const { t } = useI18n();
  const reading = useContext(ReadingContext),
    thread = useContext(ThreadContext);
  const ref = useRef<HTMLButtonElement>(null);
  const term =
    reading && typeof children === 'string'
      ? resolveTerm(reading, children, echo)
      : undefined;
  const pair = term?.pair;
  const id = term?.id,
    at = term?.at;
  useLayoutEffect(() => {
    if (
      !reading ||
      (!reading.live && !echo) ||
      !thread ||
      !id ||
      at === undefined ||
      !ref.current
    )
      return;
    const key = reading.requestId + ':' + id + ':' + (echo ? 'echo' : at);
    const from = ref.current;
    // Let sibling source rows mount before focusing, even after Suspense.
    const frame = requestAnimationFrame(() => {
      if (from.isConnected && thread.once(key))
        thread.focus(id, {
          at,
          from,
          manual: false,
          pair,
          quiet: !reading.live,
        });
    });
    return () => cancelAnimationFrame(frame);
  }, [id, at, echo, pair, reading?.live, reading?.requestId, thread]);
  if (!thread || !term)
    return echo ? (
      <em className="italic">{children}</em>
    ) : (
      <strong className="font-semibold">{children}</strong>
    );
  return (
    <button
      ref={ref}
      type="button"
      className="lf-reading-term"
      data-ink={term.ink || undefined}
      aria-label={t(echo ? 'reading.quote' : 'reading.locate', {
        word: String(children),
      })}
      onClick={(event) =>
        thread.focus(term.id, {
          at: term.at,
          pair,
          from: event.currentTarget,
          manual: true,
        })
      }
    >
      {children}
    </button>
  );
}
