'use client';

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { IconButton } from '@fateclaw/chat-ui/ui';
import { useI18n } from '@/lib/i18n';

// A direct link has no in-app screen to return to. Only go back if the
// navigation originated in this document. No session IDs are stored here.
const HasPreviousPage = createContext(false);

export function MobileLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const first = useRef(path);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    let frame = 0;
    const clear = () => {
      delete root.dataset.keyboard;
      root.style.removeProperty('--ui-viewport');
      root.style.removeProperty('--ui-viewport-top');
    };
    const update = () => {
      // iOS pans the visual viewport over the layout viewport. With a
      // resizing keyboard (Android), dvh is already the correct dimension.
      if (viewport.scale !== 1 || root.clientHeight - viewport.height < 90) {
        clear();
        return;
      }
      root.dataset.keyboard = '';
      root.style.setProperty(
        '--ui-viewport',
        Math.round(viewport.height) + 'px',
      );
      root.style.setProperty(
        '--ui-viewport-top',
        Math.max(0, Math.round(viewport.offsetTop)) + 'px',
      );
      const active = document.activeElement;
      if (active instanceof HTMLElement && active.closest('.ui-sheet-body')) {
        const bounds = active.getBoundingClientRect();
        const body = active.closest('.ui-sheet-body')!;
        const clip = body.getBoundingClientRect();
        if (bounds.top < clip.top || bounds.bottom > clip.bottom)
          active.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    update();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
      clear();
    };
  }, []);
  return (
    <HasPreviousPage.Provider value={first.current !== path}>
      {children}
    </HasPreviousPage.Provider>
  );
}

export function PageHeader({ children }: { children: ReactNode }) {
  const canReturn = useContext(HasPreviousPage);
  const router = useRouter();
  const { t } = useI18n();
  return (
    <header className="ui-page-head">
      <IconButton
        className="ui-page-back"
        label={t('letfate.back')}
        onClick={() => (canReturn ? router.back() : router.replace('/'))}
      >
        <ChevronLeft size={23} strokeWidth={1.7} />
      </IconButton>
      {children}
    </header>
  );
}
