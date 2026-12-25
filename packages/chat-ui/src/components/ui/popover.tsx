'use client';

import {
  useRef,
  useLayoutEffect,
  useId,
  useState,
  type ReactNode,
} from 'react';

// Menus can sit inside a transformed composer or a scrolling sheet. A native
// popover is painted above both, while its trigger stays in the tab order.
export function Popover({
  label,
  compact = false,
  title,
  trigger,
  children,
}: {
  label: string;
  compact?: boolean;
  title: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  function close() {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    const anchor = button.current,
      popup = panel.current;
    if (!open || !anchor || !popup) return;
    const viewport = window.visualViewport;
    function place() {
      if (!popup || !anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = viewport?.width ?? innerWidth;
      const height = viewport?.height ?? innerHeight;
      const top = viewport?.offsetTop ?? 0,
        left = viewport?.offsetLeft ?? 0;
      const spaceAbove = rect.top - top - 20;
      const spaceBelow = height + top - rect.bottom - 20;
      const above = spaceBelow < popup.offsetHeight && spaceAbove > spaceBelow;
      popup.style.width = Math.min(compact ? 206 : 304, width - 24) + 'px';
      popup.style.maxHeight =
        Math.min(height - 24, Math.max(144, spaceAbove, spaceBelow)) + 'px';
      popup.style.left =
        Math.max(
          left + 12,
          Math.min(
            rect.right - popup.offsetWidth,
            left + width - popup.offsetWidth - 12,
          ),
        ) + 'px';
      const y = above ? rect.top - popup.offsetHeight - 8 : rect.bottom + 8;
      popup.style.top =
        Math.max(
          top + 12,
          Math.min(y, top + height - popup.offsetHeight - 12),
        ) + 'px';
    }
    popup.showPopover?.();
    place();
    const observer = new ResizeObserver(place);
    observer.observe(popup);
    const dismiss = (e: Event) => {
      if (
        !popup.contains(e.target as Node) &&
        !anchor.contains(e.target as Node)
      )
        setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    viewport?.addEventListener('resize', place);
    return () => {
      observer.disconnect();
      popup.hidePopover?.();
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
      viewport?.removeEventListener('resize', place);
    };
  }, [open, compact]);
  return (
    <>
      <button
        type="button"
        ref={button}
        className="ui-popover-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {trigger}
      </button>
      <div
        ref={panel}
        id={id}
        role="group"
        aria-label={title}
        popover="manual"
        hidden={!open}
        className="ui-popover ui-floating"
      >
        {children(close)}
      </div>
    </>
  );
}
