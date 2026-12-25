'use client';

import Link from 'next/link';
import {
  MessageCircleDashed,
  History,
  Menu,
  Moon,
  Monitor,
  Plus,
  Search,
  Share2,
  SquarePen,
  Sun,
  X,
  Users,
  MessagesSquare,
  Activity,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useChatSessions } from '@/features/chat/hooks/use-chat-sessions';
import { useToast } from '@/lib/use-toast';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/use-theme';
import { LanguageSwitcher } from '@/components/language-switcher';
import { TopBar } from '@/components/top-bar';
import { ErrorBoundary } from '@/components/error-boundary';

export function LetFateFrame({
  children,
  onLogout,
}: {
  children: ReactNode;
  onLogout: () => void;
}) {
  const { t } = useI18n();
  const { mode, setMode } = useTheme();
  const {
    selectedSession,
    sessions,
    setSelectedSession,
    shareSession,
    createSession,
    chatAvailable,
    loading,
  } = useChatSessions();
  const { toast } = useToast();
  const [creating, setCreating] = useState(false);
  async function openTemporary() {
    if (creating) return;
    setCreating(true);
    try {
      await createSession(undefined, true);
    } catch (error) {
      toast(
        'error',
        error instanceof Error ? error.message : t('aiChat.sendFailed'),
      );
    } finally {
      setCreating(false);
    }
  }
  const drawer = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const current = sessions.find((s) => s.id === selectedSession);
  const visible = sessions.filter((s) =>
    s.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const Theme = mode === 'dark' ? Moon : mode === 'light' ? Sun : Monitor;
  const choose = (id: string) => {
    drawer.current?.close();
    setSelectedSession(id);
    if (!id)
      requestAnimationFrame(() =>
        document.querySelector<HTMLTextAreaElement>('.lf-input')?.focus(),
      );
  };
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open],[role=dialog]')
      ) {
        event.preventDefault();
        drawer.current?.showModal();
      }
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);
  return (
    <div className="lf">
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:z-50"
        href="#main-content"
      >
        {t('shell.skipMain')}
      </a>
      <header className="lf-nav">
        <button
          type="button"
          className="lf-control"
          aria-label={t('history.title')}
          aria-haspopup="dialog"
          onClick={() => drawer.current?.showModal()}
        >
          <Menu size={21} />
        </button>
        <button
          type="button"
          className="lf-brand"
          onClick={() => choose('')}
          aria-label={t('hub.newChat')}
        >
          <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true">
            <circle cx="16" cy="16" r="15" fill="var(--lf-seal)" />
            <g
              fill="none"
              stroke="#fffaf2"
              strokeWidth="1.8"
              strokeLinecap="round"
            >
              <path d="M7 12h18M6 16h8m4 0h8M8 20h16" />
              <path d="M13 8h6M13 24h6" strokeWidth="1.45" />
            </g>
          </svg>
          LetFate
        </button>
        <div className="lf-title">{current?.title}</div>
        {chatAvailable && !selectedSession && (
          <button
            type="button"
            className="lf-control"
            aria-label={t('letfate.temporary')}
            title={t('letfate.privateHint')}
            disabled={creating}
            onClick={() => void openTemporary()}
          >
            <MessageCircleDashed size={19} />
          </button>
        )}
        {current && (
          <button
            type="button"
            className="lf-control"
            onClick={() => shareSession(current.id)}
            aria-label={t('sharePoster.title')}
          >
            <Share2 size={17} />
          </button>
        )}
        {selectedSession && (
          <button
            type="button"
            className="lf-control"
            onClick={() => choose('')}
            aria-label={t('hub.newChat')}
          >
            <SquarePen size={18} />
          </button>
        )}
        <TopBar compact onLogout={onLogout} />
      </header>
      <dialog
        ref={drawer}
        className="lf-drawer"
        aria-label={t('history.title')}
        onClose={() => setSearch('')}
        onClick={(event) => {
          if (
            event.target === drawer.current &&
            event.clientX > event.currentTarget.getBoundingClientRect().right
          )
            drawer.current?.close();
        }}
      >
        <div className="flex items-center justify-between pl-2">
          <span className="text-lg font-semibold">{t('history.title')}</span>
          <button
            type="button"
            className="lf-control"
            onClick={() => drawer.current?.close()}
            aria-label={t('sidebar.closeMenu')}
          >
            <X size={18} />
          </button>
        </div>
        <div className="lf-search">
          <Search size={16} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('sidebar.searchPlaceholder')}
            aria-label={t('sidebar.searchPlaceholder')}
          />
        </div>
        <button className="lf-link" type="button" onClick={() => choose('')}>
          <Plus size={17} />
          {t('hub.newChat')}
        </button>
        <nav className="lf-history" aria-label={t('hub.recentChats')}>
          {visible.map((item) => (
            <button
              className="lf-link"
              key={item.id}
              type="button"
              aria-current={item.id === selectedSession ? 'page' : undefined}
              onClick={() => choose(item.id)}
            >
              {item.temporary && (
                <MessageCircleDashed
                  size={16}
                  aria-label={t('letfate.temporary')}
                />
              )}
              <span className="truncate">{item.title}</span>
            </button>
          ))}
          {!visible.length && (
            <p className="p-3 text-sm text-muted">
              {loading
                ? t('common.loading')
                : !chatAvailable
                  ? t('sidebar.loginToViewSessions')
                  : t('letfate.noMatches')}
            </p>
          )}
        </nav>
        <div className="lf-drawer-end">
          {chatAvailable && (
            <>
              <Link className="lf-link" href="/history">
                <History size={17} />
                {t('hub.viewAllChats')}
              </Link>
              <Link className="lf-link" href="/clients">
                <Users size={17} />
                {t('hub.clients')}
              </Link>
            </>
          )}
          <LanguageSwitcher compact />
          <div className="flex items-center gap-1 mt-1">
            <button
              className="lf-control"
              type="button"
              onClick={() =>
                setMode(
                  mode === 'system'
                    ? 'light'
                    : mode === 'light'
                      ? 'dark'
                      : 'system',
                )
              }
              aria-label={t('sidebar.switchTheme', {
                theme: t('sidebar.themes.' + mode),
              })}
            >
              <Theme size={18} />
            </button>
            <Link
              href="/issues"
              className="lf-control"
              aria-label={t('sidebar.issues')}
            >
              <MessagesSquare size={18} />
            </Link>
            <Link
              href="/status"
              className="lf-control"
              aria-label={t('sidebar.viewStatus')}
            >
              <Activity size={18} />
            </Link>
          </div>
        </div>
      </dialog>
      {current?.temporary && (
        <p className="text-center text-xs text-muted px-3 pb-1">
          {t('letfate.privateHint')}
        </p>
      )}
      <main id="main-content">
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
    </div>
  );
}
