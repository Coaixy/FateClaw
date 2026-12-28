'use client';

import {
  BottomSheet,
  Button,
  SheetActions,
  usePanelDismiss,
  SearchField,
  ActionRow,
  IconButton,
  LinkRow,
} from '@fateclaw/chat-ui/ui';
import {
  MessageCircleDashed,
  ChevronDown,
  Bookmark,
  SlidersHorizontal,
  History,
  Menu,
  Plus,
  Share2,
  SquarePen,
  ChevronRight,
  X,
  MessagesSquare,
  Settings2,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useChatSessions } from '@/features/chat/hooks/use-chat-sessions';
import { useToast } from '@fateclaw/chat-ui/lib/use-toast';
import { useI18n } from '@fateclaw/chat-ui/lib/i18n';
import { useTheme } from '@/lib/use-theme';
import { TopBar } from '@/components/top-bar';
import {
  calendarDay,
  useSessionDay,
} from '@/features/chat/hooks/use-session-day';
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
  useTheme();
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
  const [modeSession, setModeSession] = useState('');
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
  const startAfterClose = useRef(false);
  const focusInput = () =>
    document
      .querySelector<HTMLTextAreaElement>('.lf-input')
      ?.focus({ preventScroll: true });
  const [search, setSearch] = useState('');
  const { dismiss, gesture } = usePanelDismiss(drawer, 'left', () =>
    drawer.current?.close(),
  );
  const day = useSessionDay();
  const openDrawer = () => {
    drawer.current?.showModal();
    drawer.current?.querySelector('h2')?.focus({ preventScroll: true });
  };
  const period = (date: string) => {
    const age = day - calendarDay(new Date(date));
    return age === 0
      ? 'sidebar.today'
      : age === 1
        ? 'sidebar.yesterday'
        : 'sidebar.filters.older';
  };
  const current = !page
    ? sessions.find((s) => s.id === selectedSession)
    : undefined;
  const visible = sessions.filter((s) =>
    s.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const choose = (id: string) => {
    setSelectedSession(id);
    if (drawer.current?.open) {
      startAfterClose.current = !id;
      dismiss();
    } else if (!id) focusInput();
  };
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open],[role=dialog]')
      ) {
        event.preventDefault();
        openDrawer();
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
          onClick={openDrawer}
        >
          <Menu size={21} />
        </IconButton>
        <div className="lf-title" key={current?.id}>
          {current?.temporary ? (
            <button
              type="button"
              className="lf-mode"
              aria-haspopup="dialog"
              aria-expanded={modeSession === current.id}
              onClick={() => setModeSession(current.id)}
            >
              <MessageCircleDashed size={17} />
              <span>{t('letfate.temporary')}</span>
              <ChevronDown size={14} />
            </button>
          ) : !page && !selectedSession ? (
            <span className="lf-wordmark">{t('common.brandName')}</span>
          ) : (
            current?.title
          )}
        </div>
        {!page && chatAvailable && !selectedSession && (
          <IconButton
            label={t('letfate.temporary')}
            disabled={creating}
            onClick={() => void openTemporary()}
          >
            <MessageCircleDashed size={19} />
          </IconButton>
        )}
        {current && !current.temporary && (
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
        <TopBar compact personal onLogout={onLogout} />
      </header>
      <dialog
        ref={drawer}
        {...gesture}
        onCancel={(event) => {
          event.preventDefault();
          dismiss();
        }}
        onClickCapture={(event) => {
          if ((event.target as HTMLElement).closest('a[href]'))
            drawer.current?.close();
        }}
        className="lf-drawer"
        aria-label={t('history.title')}
        onClose={() => {
          setSearch('');
          if (startAfterClose.current) focusInput();
          startAfterClose.current = false;
        }}
        onClick={(event) => {
          if (
            event.target === drawer.current &&
            event.clientX > event.currentTarget.getBoundingClientRect().right
          )
            dismiss();
        }}
      >
        <div className="flex items-center justify-between pl-2">
          <h2 tabIndex={-1} className="text-lg font-semibold outline-none">
            {t('history.title')}
          </h2>
          <IconButton onClick={dismiss} label={t('sidebar.closeMenu')}>
            <X size={18} />
          </IconButton>
        </div>
        {chatAvailable && (sessions.length > 0 || !!search) && (
          <SearchField
            label={t('sidebar.searchPlaceholder')}
            value={search}
            onChange={setSearch}
          />
        )}
        <ActionRow
          className="lf-start"
          icon={<Plus size={18} />}
          onClick={() => choose('')}
        >
          {t('hub.newChat')}
        </ActionRow>
        <nav className="lf-history" aria-label={t('hub.recentChats')}>
          {visible.map((item, i) => (
            <Fragment key={item.id}>
              {!search.trim() &&
                (i === 0 ||
                  period(item.updated_at) !==
                    period(visible[i - 1].updated_at)) && (
                  <h3>{t(period(item.updated_at))}</h3>
                )}
              <ActionRow
                style={i < 6 ? { animationDelay: i * 18 + 'ms' } : undefined}
                aria-current={item.id === selectedSession ? 'page' : undefined}
                icon={item.temporary ? <MessageCircleDashed size={16} /> : null}
                onClick={() => choose(item.id)}
              >
                {item.title}
              </ActionRow>
            </Fragment>
          ))}
          {!visible.length && (
            <p className="p-3 text-sm text-muted">
              {loading
                ? t('common.loading')
                : !chatAvailable
                  ? t('sidebar.loginToViewSessions')
                  : t(
                      search.trim()
                        ? 'letfate.noMatches'
                        : 'sidebar.noSessions',
                    )}
            </p>
          )}
        </nav>
        <div className="lf-drawer-end">
          {chatAvailable ? (
            <LinkRow
              href="/history"
              icon={<History size={18} />}
              trailing={<ChevronRight size={16} />}
            >
              {t('hub.viewAllChats')}
            </LinkRow>
          ) : (
            <>
              <LinkRow href="/profile" icon={<Settings2 size={18} />}>
                {t('letfate.settings')}
              </LinkRow>
              <LinkRow href="/issues" icon={<MessagesSquare size={18} />}>
                {t('letfate.feedback')}
              </LinkRow>
            </>
          )}
        </div>
      </dialog>
      {current?.temporary && modeSession === current.id && (
        <BottomSheet
          open
          size="sm"
          title={t('letfate.temporary')}
          closeLabel={t('letfate.close')}
          onClose={() => setModeSession('')}
          footer={
            <SheetActions>
              <Button
                type="button"
                onClick={() => {
                  setModeSession('');
                  choose('');
                }}
                icon={<SquarePen size={17} />}
              >
                {t('letfate.normalChat')}
              </Button>
            </SheetActions>
          }
        >
          <dl className="ui-facts lf-mode-facts">
            <div>
              <dt>
                <History />
                {t('letfate.modeHistory')}
              </dt>
              <dd>{t('letfate.keepHistory')}</dd>
            </div>
            <div>
              <dt>
                <Bookmark />
                {t('letfate.modeMemory')}
              </dt>
              <dd>{t('letfate.noMemory')}</dd>
            </div>
            <div>
              <dt>
                <SlidersHorizontal />
                {t('letfate.modePreferences')}
              </dt>
              <dd>{t('letfate.noPreferences')}</dd>
            </div>
          </dl>
        </BottomSheet>
      )}
      <main id="main-content">
        <ErrorBoundary>{children}</ErrorBoundary>
      </main>
    </div>
  );
}
