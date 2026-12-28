'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/features/auth/hooks/use-auth';
import {
  ChatSessionsProvider,
  isAiChatPath,
  useChatSessions,
} from '@/features/chat/hooks/use-chat-sessions';
import { buildLoginHref } from '@/lib/auth-redirect';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { LetFateFrame } from './ai-chat/letfate-frame';
import { Sidebar } from './sidebar';
import { TopBar } from './top-bar';
import { ErrorBoundary } from './error-boundary';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'fateclaw:sidebar-collapsed';

export function AppShell({
  children,
  wide,
  noPadding,
  letFate = false,
  requireAuth = true,
}: {
  children: React.ReactNode;
  wide?: boolean;
  noPadding?: boolean;
  requireAuth?: boolean;
  letFate?: boolean;
}) {
  const { t } = useI18n();
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  useEffect(() => {
    try {
      setSidebarCollapsed(
        window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true',
      );
    } catch {}
  }, []);

  useEffect(() => {
    if (requireAuth && !loading && !user) {
      window.location.replace(buildLoginHref());
    }
  }, [loading, requireAuth, user]);

  if (requireAuth && loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <div className="w-4 h-4 border-2 border-muted border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (requireAuth && !user) {
    return (
      <div className="min-h-dvh flex items-center justify-center px-6">
        <div className="flex items-center gap-3 rounded-2xl border border-hairline bg-surface-card px-5 py-4 text-sm text-ink shadow-sm">
          <div className="w-4 h-4 border-2 border-muted border-t-transparent rounded-full animate-spin shrink-0" />
          <span>{t('shell.redirectingLogin')}</span>
        </div>
      </div>
    );
  }

  const handleLogout = () => {
    logout();
    router.replace('/login');
  };

  if (letFate || !noPadding) {
    return (
      <ChatSessionsProvider>
        <LetFateFrame page={!letFate} wide={wide} onLogout={handleLogout}>
          {children}
          {!letFate && (
            <ComplianceFooterSlot
              pathname={pathname}
              wide={wide}
              noPadding={noPadding}
            />
          )}
        </LetFateFrame>
      </ChatSessionsProvider>
    );
  }

  const toggleSidebar = () => {
    const nextCollapsed = !sidebarCollapsed;
    setSidebarCollapsed(nextCollapsed);
    try {
      window.localStorage.setItem(
        SIDEBAR_COLLAPSED_STORAGE_KEY,
        String(nextCollapsed),
      );
    } catch {}
  };

  const shellClassName = noPadding ? 'h-dvh overflow-hidden' : 'min-h-dvh';
  const contentFrameClassName = `pt-14 lg:pt-0 transition-[margin-left] duration-300 ease-out motion-reduce:transition-none ${
    sidebarCollapsed ? 'lg:ml-16' : 'lg:ml-[260px]'
  } ${noPadding ? 'flex h-full flex-col overflow-hidden' : ''}`;
  const mainClassName = wide
    ? noPadding
      ? 'mx-auto flex w-full flex-1 min-h-0 max-w-[1400px] flex-col overflow-hidden px-4 pb-0 lg:px-8 lg:pt-16 animate-page-enter'
      : 'mx-auto max-w-[1400px] px-4 pb-10 lg:px-8 lg:pt-12 lg:pb-16 animate-page-enter'
    : noPadding
      ? 'mx-auto flex w-full flex-1 min-h-0 max-w-3xl flex-col overflow-hidden px-4 pb-0 lg:px-10 lg:pt-16 animate-page-enter'
      : 'mx-auto max-w-3xl px-4 pb-10 lg:px-10 lg:pt-12 lg:pb-16 animate-page-enter';

  return (
    <ChatSessionsProvider>
      <div className={shellClassName}>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[999] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-ink focus:text-canvas focus:text-sm focus:font-medium"
        >
          {t('shell.skipMain')}
        </a>

        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapsed={toggleSidebar}
          onLogout={handleLogout}
        />
        <div className="hidden lg:flex fixed top-4 right-6 z-30 items-center">
          <TopBar onLogout={handleLogout} />
        </div>
        <div className={contentFrameClassName}>
          <main id="main-content" className={mainClassName}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </main>
          <ComplianceFooterSlot
            pathname={pathname}
            wide={wide}
            noPadding={noPadding}
          />
        </div>
      </div>
    </ChatSessionsProvider>
  );
}

function ComplianceFooterSlot({
  pathname,
  wide,
  noPadding,
}: {
  pathname: string | null;
  wide?: boolean;
  noPadding?: boolean;
}) {
  const { selectedSession } = useChatSessions();
  const showComplianceFooter =
    !noPadding &&
    (pathname === '/' || (isAiChatPath(pathname) && !selectedSession));

  if (!showComplianceFooter) {
    return null;
  }

  return <SiteComplianceFooter wide={wide} noPadding={noPadding} />;
}

function SiteComplianceFooter({
  wide,
  noPadding,
}: {
  wide?: boolean;
  noPadding?: boolean;
}) {
  const { t } = useI18n();

  return (
    <footer
      aria-label={t('shell.complianceLabel')}
      className={`mx-auto ${
        wide ? 'max-w-[1400px] px-4 lg:px-8' : 'max-w-3xl px-4 lg:px-10'
      } ${noPadding ? 'py-4 lg:py-5' : 'pb-8 lg:pb-10'} text-center`}
    >
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-hairline/50 pt-4 text-[11px] leading-5 text-muted/70">
        <a
          href="https://beian.miit.gov.cn/"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-6 items-center transition-colors hover:text-ink"
        >
          浙ICP备2024132053号
        </a>
        <span
          className="hidden h-3 w-px bg-hairline/70 sm:inline-block"
          aria-hidden="true"
        />
        <span className="inline-flex min-h-6 items-center">
          {t('shell.modelFiling')}
        </span>
      </div>
    </footer>
  );
}
