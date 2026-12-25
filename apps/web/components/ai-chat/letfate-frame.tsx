'use client';

import {
  SearchField,
  PreferenceRow,
  ActionRow,
  IconButton,
  LinkRow,
} from '@fateclaw/chat-ui/ui';
import {
  MessageCircleDashed,
  History,
  Menu,
  Moon,
  Monitor,
  Plus,
  Share2,
  SquarePen,
  ChevronRight,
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
  page = false,
  wide = false,
  onLogout,
}: {
  children: ReactNode;
  page?: boolean;
  wide?: boolean;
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
  const current = !page
    ? sessions.find((s) => s.id === selectedSession)
    : undefined;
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
    <div className={'lf' + (page ? ' lf-page' : '') + (wide ? ' is-wide' : '')}>
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:z-50"
        href="#main-content"
      >
        {t('shell.skipMain')}
      </a>
      <header className="lf-nav">
        <IconButton
          label={t('history.title')}
          aria-haspopup="dialog"
          onClick={() => drawer.current?.showModal()}
        >
          <Menu size={21} />
        </IconButton>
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
        {!page && chatAvailable && !selectedSession && (
          <IconButton
            label={t('letfate.temporary')}
            title={t('letfate.privateHint')}
            disabled={creating}
            onClick={() => void openTemporary()}
          >
            <MessageCircleDashed size={19} />
          </IconButton>
        )}
        {current && (
          <IconButton
            onClick={() => shareSession(current.id)}
            label={t('sharePoster.title')}
          >
            <Share2 size={17} />
          </IconButton>
        )}
        {(page || selectedSession) && (
          <IconButton onClick={() => choose('')} label={t('hub.newChat')}>
            <SquarePen size={18} />
          </IconButton>
        )}
        <TopBar compact onLogout={onLogout} />
      </header>
      <dialog
        ref={drawer}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('a[href]'))
            drawer.current?.close();
        }}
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
          <IconButton
            onClick={() => drawer.current?.close()}
            label={t('sidebar.closeMenu')}
          >
            <X size={18} />
          </IconButton>
        </div>
        <SearchField
          label={t('sidebar.searchPlaceholder')}
          value={search}
          onChange={setSearch}
        />
        <ActionRow icon={<Plus size={18} />} onClick={() => choose('')}>
          {t('hub.newChat')}
        </ActionRow>
        <nav className="lf-history" aria-label={t('hub.recentChats')}>
          {visible.map((item) => (
            <ActionRow
              key={item.id}
              aria-current={item.id === selectedSession ? 'page' : undefined}
              icon={item.temporary ? <MessageCircleDashed size={16} /> : null}
              onClick={() => choose(item.id)}
            >
              {item.title}
            </ActionRow>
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
              <LinkRow
                href="/history"
                icon={<History size={18} />}
                trailing={<ChevronRight size={15} />}
              >
                {t('hub.viewAllChats')}
              </LinkRow>
              <LinkRow
                href="/clients"
                icon={<Users size={18} />}
                trailing={<ChevronRight size={15} />}
              >
                {t('hub.clients')}
              </LinkRow>
            </>
          )}
          <LanguageSwitcher row />
          <PreferenceRow
            icon={<Theme size={18} />}
            label={t('letfate.theme')}
            value={mode}
            onChange={setMode}
            options={(['system', 'light', 'dark'] as const).map((value) => ({
              value,
              label: t('sidebar.themes.' + value),
            }))}
            ariaLabel={t('sidebar.switchTheme', {
              theme: t('sidebar.themes.' + mode),
            })}
          />
          <div className="lf-utilities">
            <LinkRow href="/issues" icon={<MessagesSquare size={16} />}>
              {t('sidebar.issues')}
            </LinkRow>
            <LinkRow href="/status" icon={<Activity size={16} />}>
              {t('sidebar.status')}
            </LinkRow>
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
