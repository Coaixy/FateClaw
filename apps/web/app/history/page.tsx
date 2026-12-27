'use client';

import { Journal } from '@/components/ai-chat/journal';
import { BoardSearch } from './board-search';
import { PageHeader } from '@/components/ui/mobile-layout';

import {
  Fragment,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  Archive,
  CalendarDays,
  Check,
  MessageCircle,
  MessageCircleDashed,
  Pencil,
  RotateCcw,
  Ellipsis,
  Share2,
} from 'lucide-react';

import {
  Button,
  Pagination,
  EmptyState,
  SearchField,
  Popover,
  ActionRow,
  Input,
} from '@fateclaw/chat-ui/ui';
import { AppShell } from '@/components/app-shell';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useChatSessions } from '@/features/chat/hooks/use-chat-sessions';
import { chatSessionsApi, type ChatSession } from '@/features/chat/api';
import {
  getAuthTokenSnapshot,
  isAuthTokenSnapshotCurrent,
} from '@/lib/auth-scoped-cache';
import {
  SESSION_DATE_FILTERS,
  calendarDay,
  formatSessionTime,
  matchSessionDateFilter,
  useSessionDay,
  type SessionDateFilter,
} from '@/features/chat/hooks/use-session-day';
import { useI18n } from '@/lib/i18n';
import { useToast } from '@/lib/use-toast';

const HISTORY_PAGE_SIZE = 20;

type HistoryView = 'active' | 'archived';

/**
 * Browse active and archived web conversations with search and date filters.
 *
 * Active sessions come from ChatSessionsProvider; archived sessions load on demand.
 * Each list contains at most 500 sessions; filtering and pagination are local.
 *
 * Session consumers stay inside HistoryContent because AppShell owns the provider.
 */
export default function HistoryPage() {
  const { loading: authLoading } = useAuth();
  useEffect(() => {
    // The list endpoint checks the same token on the server. AppShell still gates rendering.
    if (authLoading && getAuthTokenSnapshot()) {
      void chatSessionsApi.list().catch(() => {});
    }
  }, [authLoading]);

  return (
    <AppShell>
      <HistoryContent />
    </AppShell>
  );
}

function HistoryContent() {
  const { user } = useAuth();
  const [section, show] = useState<'sessions' | 'boards' | 'matters'>(
    'sessions',
  );
  const boards = section === 'boards';
  const { formatDate, t } = useI18n();
  const { toast } = useToast();

  const {
    sessions,
    setSelectedSession,
    renameSession,
    archiveSession,
    archiveRevision,
    pendingArchiveIds,
    shareSession,
    touchSession,
    loading: sessionsLoading,
  } = useChatSessions();

  // 行内改名编辑态：editingId 非空表示该行正在编辑标题。
  const [editingId, setEditingId] = useState('');
  const [editingTitle, setEditingTitle] = useState('');
  const [renamingSessionId, setRenamingSessionId] = useState('');

  // 列表查询态：搜索词、日期筛选、页码。筛选变化时重置页码。
  const [query, dispatchQuery] = useReducer(
    (
      state: {
        search: string;
        dateFilter: SessionDateFilter;
        page: number;
        view: HistoryView;
      },
      action:
        | { type: 'search'; value: string }
        | { type: 'dateFilter'; value: SessionDateFilter }
        | { type: 'view'; value: HistoryView }
        | { type: 'page'; value: number },
    ) => {
      switch (action.type) {
        case 'search':
          return { ...state, search: action.value, page: 1 };
        case 'dateFilter':
          return { ...state, dateFilter: action.value, page: 1 };
        case 'view':
          return { ...state, view: action.value, page: 1 };
        case 'page':
          return { ...state, page: action.value };
      }
    },
    { search: '', dateFilter: 'all', page: 1, view: 'active' },
  );
  const { search, dateFilter, page, view } = query;
  const [archiveState, setArchiveState] = useState<{
    sessions: ChatSession[];
    loading: boolean;
    error: string;
  }>({ sessions: [], loading: true, error: '' });
  const [archiveRetry, retryArchive] = useReducer(
    (attempt: number) => attempt + 1,
    0,
  );
  const [restoringSessionId, setRestoringSessionId] = useState('');
  const restoringSessionRef = useRef('');
  const restoredDuringLoadRef = useRef<Set<string> | null>(null);
  const visibleSessions = useMemo(
    () =>
      view === 'archived'
        ? archiveState.sessions.filter(
            (session) => !pendingArchiveIds.has(session.id),
          )
        : sessions,
    [archiveState.sessions, pendingArchiveIds, sessions, view],
  );

  useEffect(() => {
    if (view !== 'archived') return;
    const controller = new AbortController();
    const restoredDuringLoad = new Set<string>();
    restoredDuringLoadRef.current = restoredDuringLoad;
    setArchiveState((previous) => ({
      ...previous,
      loading: previous.sessions.length === 0,
      error: '',
    }));
    void chatSessionsApi.archived({ signal: controller.signal }).then(
      (list) => {
        if (!controller.signal.aborted) {
          setArchiveState({
            sessions: list.filter(
              (session) => !restoredDuringLoad.has(session.id),
            ),
            loading: false,
            error: '',
          });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setArchiveState({
            sessions: [],
            loading: false,
            error:
              error instanceof Error
                ? error.message
                : t('history.loadArchivedFailed'),
          });
        }
      },
    );
    return () => {
      controller.abort();
      restoredDuringLoadRef.current = null;
    };
  }, [archiveRetry, archiveRevision, t, view]);

  // 搜索 + 日期筛选 → 分页，三层都只作用于展示层，不改动 Provider 里的原始数组。
  const today = useSessionDay();
  const normalizedSearch = search.trim().toLowerCase();
  const filteredSessions = useMemo(() => {
    const byDate = visibleSessions.filter((session) =>
      matchSessionDateFilter(
        session.deleted_at ?? session.updated_at,
        dateFilter,
        today,
      ),
    );
    if (!normalizedSearch) {
      return byDate;
    }
    return byDate.filter((session) =>
      session.title.toLowerCase().includes(normalizedSearch),
    );
  }, [visibleSessions, dateFilter, normalizedSearch, today]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredSessions.length / HISTORY_PAGE_SIZE),
  );
  const currentPage = Math.min(page, totalPages);
  const pagedSessions = filteredSessions.slice(
    (currentPage - 1) * HISTORY_PAGE_SIZE,
    currentPage * HISTORY_PAGE_SIZE,
  );

  const showSkeleton =
    view === 'archived'
      ? archiveState.loading
      : sessions.length === 0 && sessionsLoading;

  const openSession = (sessionId: string) => {
    setSelectedSession(sessionId);
  };

  const startEditing = (session: ChatSession) => {
    setEditingId(session.id);
    setEditingTitle(session.title);
    setRenamingSessionId('');
  };

  const resetEditing = () => {
    setEditingId('');
    setEditingTitle('');
  };

  const saveSessionTitle = async (sessionId: string) => {
    const normalizedTitle = editingTitle.trim();
    if (!normalizedTitle) {
      toast('error', t('sidebar.emptyTitle'));
      return;
    }

    const currentSession = sessions.find((session) => session.id === sessionId);
    if (!currentSession) {
      toast('error', t('sidebar.sessionMissing'));
      resetEditing();
      return;
    }

    if (normalizedTitle === currentSession.title) {
      resetEditing();
      return;
    }

    setRenamingSessionId(sessionId);
    try {
      await renameSession(sessionId, normalizedTitle);
      toast('success', t('sidebar.titleUpdated'));
      resetEditing();
    } catch (error) {
      setRenamingSessionId('');
      toast(
        'error',
        error instanceof Error ? error.message : t('sidebar.titleUpdateFailed'),
      );
    }
  };

  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const handleArchive = async (sessionId: string) => {
    const owner = getAuthTokenSnapshot();
    try {
      if (await archiveSession(sessionId)) {
        if (!here.current || !isAuthTokenSnapshotCurrent(owner)) return;
        toast('success', t('sidebar.archivedToast'), 5200, {
          label: t('letfate.undo'),
          run: () => {
            if (here.current && isAuthTokenSnapshotCurrent(owner))
              void handleRestore(sessionId);
          },
        });
      }
    } catch (error) {
      toast(
        'error',
        error instanceof Error ? error.message : t('sidebar.archiveFailed'),
      );
    }
  };

  const handleRestore = async (sessionId: string) => {
    if (restoringSessionRef.current) return;
    restoringSessionRef.current = sessionId;
    setRestoringSessionId(sessionId);
    try {
      const restored = await chatSessionsApi.restore(sessionId);
      restoredDuringLoadRef.current?.add(sessionId);
      touchSession(restored.id, restored);
      setArchiveState((previous) => ({
        ...previous,
        sessions: previous.sessions.filter(
          (session) => session.id !== sessionId,
        ),
      }));
      toast('success', t('history.restoredToast'));
    } catch (error) {
      toast(
        'error',
        error instanceof Error ? error.message : t('history.restoreFailed'),
      );
    } finally {
      restoringSessionRef.current = '';
      setRestoringSessionId('');
    }
  };

  const activeDateFilterLabel = t(
    SESSION_DATE_FILTERS.find((item) => item.value === dateFilter)?.labelKey ??
      'sidebar.filters.all',
  );

  // 空态文案区分「真的没有对话」「筛选无结果」两种情况，复用侧栏文案。
  const emptyMessage = normalizedSearch
    ? dateFilter === 'all'
      ? t('sidebar.noMatchedSearch', { query: search.trim() })
      : t('sidebar.noMatchedSearchInFilter', {
          query: search.trim(),
          filter: activeDateFilterLabel,
        })
    : dateFilter === 'all'
      ? t(view === 'archived' ? 'history.emptyArchived' : 'sidebar.noSessions')
      : t('sidebar.noSessionsInFilter', { filter: activeDateFilterLabel });

  return (
    <div className="ui-page lf-records">
      <PageHeader>
        <h1>{t(view === 'archived' ? 'sidebar.archived' : 'history.title')}</h1>
        <Button
          variant="ghost"
          icon={
            view === 'archived' ? (
              <MessageCircle size={16} />
            ) : (
              <Archive size={16} />
            )
          }
          disabled={!!restoringSessionId}
          onClick={() => {
            resetEditing();
            show('sessions');
            dispatchQuery({
              type: 'view',
              value: view === 'archived' ? 'active' : 'archived',
            });
          }}
        >
          {t(view === 'archived' ? 'history.active' : 'sidebar.archived')}
        </Button>
      </PageHeader>
      {view === 'active' && (
        <div className="mb-3 flex gap-1" role="group" aria-label="历史类型">
          <Button
            size="sm"
            variant={section === 'sessions' ? 'secondary' : 'ghost'}
            aria-pressed={section === 'sessions'}
            onClick={() => show('sessions')}
          >
            对话
          </Button>
          <Button
            size="sm"
            variant={boards ? 'secondary' : 'ghost'}
            aria-pressed={boards}
            onClick={() => show('boards')}
          >
            盘面
          </Button>
          <Button
            size="sm"
            variant={section === 'matters' ? 'secondary' : 'ghost'}
            aria-pressed={section === 'matters'}
            onClick={() => show('matters')}
          >
            事项
          </Button>
        </div>
      )}
      {section === 'matters' && view === 'active' ? (
        <Journal key={user?.id} />
      ) : boards && view === 'active' ? (
        <BoardSearch key={user?.id} />
      ) : (
        <section className="ui-block">
          {(visibleSessions.length > 0 || !!search || dateFilter !== 'all') && (
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <SearchField
                  label={t('sidebar.searchPlaceholder')}
                  value={search}
                  onChange={(value) => dispatchQuery({ type: 'search', value })}
                />
              </div>
              <Popover
                compact
                title={t('letfate.dates')}
                label={t('letfate.dates') + ' · ' + activeDateFilterLabel}
                trigger={
                  <>
                    <CalendarDays size={18} />
                    {dateFilter !== 'all' && activeDateFilterLabel}
                  </>
                }
              >
                {(close) =>
                  SESSION_DATE_FILTERS.map(({ value, labelKey }) => (
                    <ActionRow
                      key={value}
                      aria-pressed={value === dateFilter}
                      trailing={
                        value === dateFilter ? <Check size={16} /> : null
                      }
                      onClick={() => {
                        dispatchQuery({ type: 'dateFilter', value });
                        close();
                      }}
                    >
                      {t(labelKey)}
                    </ActionRow>
                  ))
                }
              </Popover>
            </div>
          )}
          {/* 会话列表（AppShell 已保证登录态，无需单独处理未登录分支） */}
          {showSkeleton ? (
            <HistorySkeleton />
          ) : view === 'archived' && archiveState.error ? (
            <div role="alert" className="ui-blank">
              <p className="text-error">{archiveState.error}</p>
              <Button type="button" variant="ghost" onClick={retryArchive}>
                {t('history.retry')}
              </Button>
            </div>
          ) : filteredSessions.length === 0 ? (
            <EmptyState icon={<MessageCircle />}>{emptyMessage}</EmptyState>
          ) : (
            <>
              <div className="lf-session-list">
                {pagedSessions.map((session, index) => {
                  const isEditing = session.id === editingId;
                  const isRenaming = session.id === renamingSessionId;
                  const isArchived = Boolean(session.deleted_at);
                  const timestamp = session.deleted_at ?? session.updated_at;
                  const day = calendarDay(new Date(timestamp));
                  const previous = pagedSessions[index - 1];
                  const startsDay =
                    !previous ||
                    day !==
                      calendarDay(
                        new Date(previous.deleted_at ?? previous.updated_at),
                      );
                  const dateLabel = formatSessionTime(
                    timestamp,
                    today,
                    t,
                    formatDate,
                  );
                  const dateHeading = startsDay && (
                    <h2 className="lf-history-day">
                      {dateLabel}
                      {today >= day && today - day < 7 && (
                        <span>
                          {' · ' +
                            formatDate(timestamp, {
                              month: 'short',
                              day: 'numeric',
                            })}
                        </span>
                      )}
                    </h2>
                  );
                  const time = formatDate(timestamp, {
                    hour: '2-digit',
                    minute: '2-digit',
                  });

                  if (isEditing) {
                    // 编辑态整行替换成输入框容器，避免按钮冒泡误触会话跳转。
                    return (
                      <div key={session.id} className="py-3">
                        {dateHeading}
                        <Input
                          type="text"
                          value={editingTitle}
                          autoFocus
                          maxLength={80}
                          onChange={(event) =>
                            setEditingTitle(event.target.value)
                          }
                          onKeyDown={(event) => {
                            if (
                              event.key === 'Enter' &&
                              !event.nativeEvent.isComposing
                            ) {
                              event.preventDefault();
                              void saveSessionTitle(session.id);
                            }
                            if (event.key === 'Escape') {
                              event.preventDefault();
                              resetEditing();
                            }
                          }}
                          aria-label={t('sidebar.editTitle')}
                        />
                        <div className="mt-2 flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={resetEditing}
                            disabled={isRenaming}
                          >
                            {t('common.cancel')}
                          </Button>
                          <Button
                            type="button"
                            onClick={() => void saveSessionTitle(session.id)}
                            loading={isRenaming}
                          >
                            {isRenaming ? t('common.saving') : t('common.save')}
                          </Button>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <Fragment key={session.id}>
                      {dateHeading}
                      <div className="lf-record flex w-full items-center gap-1">
                        <div
                          role={isArchived ? undefined : 'button'}
                          tabIndex={isArchived ? undefined : 0}
                          onClick={
                            isArchived
                              ? undefined
                              : () => openSession(session.id)
                          }
                          onKeyDown={
                            isArchived
                              ? undefined
                              : (event) => {
                                  if (
                                    event.key === 'Enter' ||
                                    event.key === ' '
                                  ) {
                                    event.preventDefault();
                                    openSession(session.id);
                                  }
                                }
                          }
                          className={`flex flex-1 min-w-0 items-center gap-3 py-3.5 rounded-xl text-left transition-colors ${isArchived ? '' : 'cursor-pointer hover:bg-surface-soft'}`}
                        >
                          <time dateTime={timestamp}>
                            <span className="sr-only">{dateLabel} </span>
                            {time}
                          </time>

                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 font-medium leading-snug text-ink">
                              {session.title}
                            </p>
                            {(isArchived ||
                              session.temporary ||
                              session.share_active ||
                              session.share_token) && (
                              <div className="ui-muted flex flex-wrap items-center gap-x-3 gap-y-0.5">
                                {isArchived && (
                                  <span>
                                    {t('history.archivedAt', {
                                      time: dateLabel,
                                    })}
                                  </span>
                                )}
                                {session.temporary && (
                                  <span className="inline-flex items-center gap-1">
                                    <MessageCircleDashed
                                      size={14}
                                      aria-hidden
                                    />
                                    {t('letfate.temporary')}
                                  </span>
                                )}
                                {session.share_active || session.share_token ? (
                                  <span className="inline-flex items-center gap-1 text-primary">
                                    <Share2 size={10} aria-hidden="true" />
                                    {t('sidebar.shared')}
                                  </span>
                                ) : null}
                              </div>
                            )}
                          </div>
                        </div>
                        {isArchived ? (
                          <Button
                            variant="secondary"
                            type="button"
                            onClick={() => void handleRestore(session.id)}
                            disabled={Boolean(restoringSessionId)}
                            loading={restoringSessionId === session.id}
                            icon={<RotateCcw size={15} />}
                          >
                            {t(
                              restoringSessionId === session.id
                                ? 'history.restoring'
                                : 'history.restore',
                            )}
                          </Button>
                        ) : (
                          <Popover
                            compact
                            title={t('letfate.actions')}
                            label={t('letfate.actions') + ' · ' + session.title}
                            trigger={<Ellipsis size={19} />}
                          >
                            {(close) => (
                              <>
                                <ActionRow
                                  icon={<Share2 size={16} />}
                                  onClick={() => {
                                    close();
                                    shareSession(session.id);
                                  }}
                                >
                                  {t('sharePoster.title')}
                                </ActionRow>
                                <ActionRow
                                  icon={<Pencil size={16} />}
                                  onClick={() => {
                                    close();
                                    startEditing(session);
                                  }}
                                >
                                  {t('sidebar.modifyTitle')}
                                </ActionRow>
                                <ActionRow
                                  icon={<Archive size={16} />}
                                  onClick={() => {
                                    close();
                                    void handleArchive(session.id);
                                  }}
                                >
                                  {t('sidebar.archiveChat')}
                                </ActionRow>
                              </>
                            )}
                          </Popover>
                        )}
                      </div>
                    </Fragment>
                  );
                })}
              </div>

              <Pagination
                page={currentPage}
                pages={totalPages}
                previousLabel={t('sidebar.previousPage')}
                nextLabel={t('sidebar.nextPage')}
                onChange={(value) => dispatchQuery({ type: 'page', value })}
              />
            </>
          )}
        </section>
      )}
    </div>
  );
}

function HistorySkeleton() {
  const { t } = useI18n();
  return (
    <div
      className="divide-y divide-hairline"
      role="status"
      aria-label={t('sidebar.loadingSessions')}
    >
      {[0, 1, 2, 3, 4].map((index) => (
        <div
          key={index}
          className="flex items-start gap-3 rounded-xl border border-hairline bg-surface-raised px-4 py-3"
        >
          <div className="h-6 w-6 shrink-0 ui-skeleton" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-3.5 w-48 ui-skeleton" />
            <div className="h-2.5 w-20 ui-skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}
