'use client';

import { Children, useContext, useLayoutEffect, useRef } from 'react';
import { Scenery } from './scenery';
import { ReadingContext, ReadingTerm, ThreadContext } from './thread';

// Fade only the growing edge. Already-read paragraphs, pasted text, code
// and the final document remain ordinary selectable DOM text.
export function FlowParagraph({
  children,
  growing,
}: {
  children: React.ReactNode;
  growing: boolean;
}) {
  const context = useContext(ReadingContext);
  // "只回答宫名" can legitimately produce one bare value. Resolve only
  // a complete paragraph, never a prefix in a growing answer or a substring.
  if (!growing && context?.board && typeof children === 'string') {
    const word =
      children.endsWith('。') || children.endsWith('.')
        ? children.slice(0, -1)
        : children;
    if (context.board.terms.has(word)) {
      return (
        <p className="mb-4 last:mb-0 break-words whitespace-pre-wrap">
          <ReadingTerm>{word}</ReadingTerm>
          {children.slice(word.length)}
        </p>
      );
    }
  }
  return (
    <p className="mb-4 last:mb-0 break-words whitespace-pre-wrap">
      {!growing || !context?.live
        ? children
        : Children.map(children, (piece) => {
            if (typeof piece !== 'string' || !piece) return piece;
            const chars = Array.from(piece),
              groups: React.ReactNode[] = [];
            const from = Math.max(0, Math.floor(chars.length / 3) * 3 - 24);
            if (from) groups.push(chars.slice(0, from).join(''));
            for (let i = from; i < chars.length; i += 3)
              groups.push(
                <span className="lf-fresh-ink" key={i}>
                  {chars.slice(i, i + 3).join('')}
                </span>,
              );
            return groups;
          })}
    </p>
  );
}

// A dedicated Markdown blockquote containing only a bold sentence is
// the agent's optional pull quote. Leave ordinary quotations untouched.
export function ReadingQuote({
  text,
  children,
}: {
  text?: string;
  children: React.ReactNode;
}) {
  const context = useContext(ReadingContext),
    thread = useContext(ThreadContext);
  const ref = useRef<HTMLQuoteElement>(null);
  const quote = text?.trim();
  const points = quote ? Array.from(quote) : [];
  const enabled =
    !!context && !!quote && !quote.includes('\n') && points.length <= 32;
  useLayoutEffect(() => {
    if (
      enabled &&
      context?.live &&
      ref.current &&
      thread?.once('quote:' + context.requestId)
    )
      ref.current.dataset.reveal = 'true';
  }, [context?.requestId, context?.live, enabled, thread]);
  if (!enabled) return children;
  const cut = points.findIndex(
    (p, i) =>
      i >= 3 &&
      i <= points.length - 5 &&
      i >= points.length * 0.3 &&
      i <= points.length * 0.65 &&
      '，。；、？！,;'.includes(p),
  );
  return (
    <blockquote
      ref={ref}
      className="lf-lake-quote"
      data-length={points.length > 20 ? 'long' : 'short'}
    >
      <Scenery scene="lake" />
      <Scenery scene="boat" animate={context.live} />
      <p>
        {cut > 0 ? (
          <>
            {points.slice(0, cut + 1).join('')}
            <br />
            {points.slice(cut + 1).join('')}
          </>
        ) : (
          quote
        )}
        <i aria-hidden="true" />
      </p>
    </blockquote>
  );
}
