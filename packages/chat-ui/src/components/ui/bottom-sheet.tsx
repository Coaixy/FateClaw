'use client';

import {
  ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useId,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { usePanelDismiss, useSheetStep } from './panel-motion';
import { IconButton } from './controls';
import { ArrowLeft, X } from 'lucide-react';

/**
 * 全局 body scroll lock 引用计数。
 * 多个 BottomSheet 同时打开时（例如 BundleForm 上再弹 confirm），
 * 只有所有 sheet 都关闭才还原 body overflow。
 */
let bodyLockCount = 0;
let savedBodyOverflow: string | null = null;

function lockBody() {
  if (typeof document === 'undefined') return;
  if (bodyLockCount === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  bodyLockCount += 1;
}

function unlockBody() {
  if (typeof document === 'undefined') return;
  bodyLockCount = Math.max(0, bodyLockCount - 1);
  if (bodyLockCount === 0 && savedBodyOverflow !== null) {
    document.body.style.overflow = savedBodyOverflow;
    savedBodyOverflow = null;
  }
}

export type BottomSheetVariant = 'sheet' | 'fullscreen-sheet';
export type BottomSheetSize = 'sm' | 'md' | 'lg';

const SIZE_CLASS: Record<BottomSheetSize, string> = {
  sm: 'md:max-w-[400px]',
  md: 'md:max-w-[560px]',
  lg: 'md:max-w-[800px]',
};

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  variant?: BottomSheetVariant;
  size?: BottomSheetSize;
  title?: ReactNode;
  titleExtra?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  closeLabel?: string;
  busy?: boolean;
  stepKey?: string;
  stepDepth?: number;
  footer?: ReactNode;
  closeOnOverlay?: boolean;
  zIndex?: number;
  'aria-label'?: string;
  hideCloseButton?: boolean;
  initialFocusRef?: RefObject<HTMLElement | null>;
  fillHeight?: boolean;
  children: ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  variant = 'sheet',
  size = 'md',
  title,
  titleExtra,
  onBack,
  backLabel = '返回',
  closeLabel = '关闭',
  busy = false,
  stepKey,
  stepDepth,
  footer,
  closeOnOverlay = true,
  zIndex = 100,
  hideCloseButton = false,
  initialFocusRef,
  fillHeight = false,
  children,
  ...rest
}: BottomSheetProps) {
  const titleId = useId();
  const content = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const { dismiss, gesture } = usePanelDismiss(
    panelRef,
    'bottom',
    onClose,
    mounted && open && !busy,
  );
  useSheetStep(panelRef, content, open && mounted, stepKey, stepDepth);
  useEffect(() => setMounted(true), []);

  // body scroll lock
  useEffect(() => {
    if (!open) return;
    lockBody();
    return () => unlockBody();
  }, [open]);

  // ESC 关闭 + focus trap
  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const top = Array.from(document.querySelectorAll('[role="dialog"]')).at(
        -1,
      );
      if (
        e.defaultPrevented ||
        document.querySelector('dialog[open],[role=alertdialog]') ||
        top !== panelRef.current
      )
        return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!busy) dismiss();
        return;
      }
      if (e.key === 'Tab') {
        trapTab(e);
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, dismiss, busy]);

  useLayoutEffect(() => {
    if (!open || !mounted) return;
    const panel = panelRef.current;
    if (!panel) return;
    previouslyFocusedRef.current = document.activeElement as HTMLElement;
    const background = Array.from(document.body.children).filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement &&
        (el.matches('[data-ui-overlay]') ||
          !!el.querySelector('#main-content')) &&
        !el.contains(panel) &&
        !el.inert,
    );
    background.forEach((el) => {
      el.inert = true;
    });
    return () => {
      background.forEach((el) => {
        el.inert = false;
      });
      previouslyFocusedRef.current?.focus?.({ preventScroll: true });
    };
  }, [open, mounted]);

  useLayoutEffect(() => {
    if (!mounted || !open) return;
    const frame = requestAnimationFrame(() => {
      if (content.current) content.current.scrollTop = 0;
      (initialFocusRef?.current ?? titleRef.current ?? panelRef.current)?.focus(
        { preventScroll: true },
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [open, mounted, initialFocusRef, stepKey]);

  if (!mounted || !open) return null;

  const isFullscreen = variant === 'fullscreen-sheet';

  const sheet = (
    <div data-ui-overlay="" className="ui-overlay" style={{ zIndex }}>
      <div
        className="ui-scrim"
        onClick={() => closeOnOverlay && !busy && dismiss()}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={rest['aria-label']}
        aria-labelledby={title && !rest['aria-label'] ? titleId : undefined}
        className={`ui-sheet ${SIZE_CLASS[size]}`}
        data-full={isFullscreen}
        data-fill={fillHeight}
      >
        <div className="ui-grip" aria-hidden="true" {...gesture} />
        {(title || !hideCloseButton) && (
          <header className="ui-sheet-header" {...gesture}>
            {onBack && (
              <IconButton label={backLabel} onClick={onBack} disabled={busy}>
                <ArrowLeft size={19} />
              </IconButton>
            )}
            <h2 tabIndex={-1} ref={titleRef} id={titleId}>
              {title}
            </h2>
            {titleExtra}
            {!hideCloseButton && (
              <IconButton label={closeLabel} onClick={dismiss} disabled={busy}>
                <X size={19} />
              </IconButton>
            )}
          </header>
        )}
        <div ref={content} data-artifact-viewport className="ui-sheet-body">
          {children}
        </div>
        {footer && <footer className="ui-sheet-footer">{footer}</footer>}
      </div>
    </div>
  );

  // 内部再打开 BottomSheet 时需要脱离父级 transform / overflow，避免移动端被主面板裁切。
  return createPortal(sheet, document.body);
}

// ─────────────────────────────────────────────────────────────
// Focus trap 辅助
// ─────────────────────────────────────────────────────────────

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'summary',
  'button:not([disabled])',
  'input:not([disabled])',
  'textarea:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(root: HTMLElement): HTMLElement[] {
  return Array.from(
    root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (el) => !el.hasAttribute('aria-hidden') && el.offsetParent !== null, // 过滤掉被 display:none 隐藏的
  );
}

/** Only the topmost dialog owns keyboard focus when sheets are nested. */
function trapTab(e: KeyboardEvent) {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"]');
  const topPanel = dialogs[dialogs.length - 1];
  if (!topPanel) return;
  const focusables = getFocusableElements(topPanel);
  if (focusables.length === 0) return;

  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement as HTMLElement | null;

  if (
    e.shiftKey &&
    (active === first || !focusables.includes(active as HTMLElement))
  ) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
