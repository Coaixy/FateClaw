'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { PageHeading } from '@/components/ui/workspace';
import { useSearchParams } from 'next/navigation';
import { toAdminDocumentHref } from '@/lib/admin-navigation';
import {
  admin,
  AdminChatSession,
  AdminMessage,
  AdminUser,
} from '@/lib/admin-api';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  MonitorSmartphone,
  MessagesSquare,
  MessageCircle,
} from 'lucide-react';
import { AdminSessionDetailModal } from '@/components/chat/admin-session-detail-modal';
import {
  DeletedBadge,
  MessageTimeline,
} from '@/components/messages/message-timeline';
import { AdminSearchInput } from '@/components/ui/admin-search';
import { AdminCopyButton } from '@/components/ui/admin-controls';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useAdminSession } from '@/lib/admin-session';
import type { MessageDto } from '@fateclaw/contracts/chat';

const SESSION_MESSAGE_PAGE_SIZE = 200;
const SESSION_FETCH_LIMIT = 200;

function replaceMessagesQuery(input: {
  userId: string;
  accountId: string;
  sessionId: string;
}) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  if (input.userId) params.set('user_id', input.userId);
  if (input.accountId) params.set('account_id', input.accountId);
  if (input.sessionId) params.set('session_id', input.sessionId);
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    toAdminDocumentHref(`/messages${query ? `?${query}` : ''}`),
  );
}

function formatDateTime(iso: string | null | undefined) {
  if (!iso) return '暂无';
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function AdminMessagesContent() {
  const searchParams = useSearchParams();
  const { role } = useAdminSession();
  const initialAccountId = searchParams.get('account_id') || '';
  const initialSessionId = searchParams.get('session_id') || '';

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [messages, setMessages] = useState<AdminMessage[]>([]);
  const [fullMessages, setFullMessages] = useState<MessageDto[]>([]);
  const [sessions, setSessions] = useState<AdminChatSession[]>([]);
  const [total, setTotal] = useState(0);
  const [sessionsTotal, setSessionsTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [msgLoading, setMsgLoading] = useState(false);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [error, setError] = useState('');

  const [selectedUserId, setSelectedUserId] = useState(
    searchParams.get('user_id') || '',
  );
  const [selectedAccountId, setSelectedAccountId] = useState(initialAccountId);
  const [selectedSessionId, setSelectedSessionId] = useState(initialSessionId);
  // 「查看完整详情」弹层目标会话 id；非空时挂载详情弹层（像用户一样看完整对话）。
  const [detailSessionId, setDetailSessionId] = useState('');
  const [accounts, setAccounts] = useState<
    { id: string; name: string; enabled: boolean }[]
  >([]);
  const [page, setPage] = useState(0);
  const [searchText, setSearchText] = useState('');
  // 会话/消息内搜索为纯客户端过滤，输入即时回显、用 200ms 防抖驱动过滤与消息高亮，避免抖动。
  const debouncedSearchText = useDebouncedValue(searchText, 200);
  const [reading, setReading] = useState(!!initialSessionId);
  const [messageQuery, setMessageQuery] = useState('');
  const prevUserIdRef = useRef(selectedUserId);
  const prevAccountIdRef = useRef(selectedAccountId);
  const initialSessionIdRef = useRef(initialSessionId);
  const messageRequestRef = useRef(0);

  const selectedSession = useMemo(
    () => sessions.find((session) => session.id === selectedSessionId) || null,
    [sessions, selectedSessionId],
  );

  const loadUsers = useCallback(async () => {
    try {
      const result = await admin.users({ page_size: 100 });
      setUsers(result.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAccounts = useCallback(async (userId: string) => {
    if (!userId) {
      setAccounts([]);
      return;
    }
    try {
      const detail = await admin.userDetail(userId);
      setAccounts(
        detail.accounts.map((a) => ({
          id: a.id,
          name: a.name || a.id,
          enabled: a.enabled,
        })),
      );
    } catch {
      setAccounts([]);
    }
  }, []);

  const loadMessages = useCallback(
    async (sessionId: string) => {
      const requestId = ++messageRequestRef.current;
      setMsgLoading(true);
      setMessages([]);
      setFullMessages([]);
      try {
        // Keep the audit page and its deletion flags; only owners can enrich it with artifacts.
        const [result, detail] = await Promise.all([
          admin.messages({
            user_id: selectedUserId || undefined,
            account_id: selectedAccountId || undefined,
            session_id: sessionId,
            limit: SESSION_MESSAGE_PAGE_SIZE,
            offset: page * SESSION_MESSAGE_PAGE_SIZE,
          }),
          role === 'owner' ? admin.chatSessionDetail(sessionId) : null,
        ]);
        if (requestId !== messageRequestRef.current) return;
        setMessages(result.messages);
        setFullMessages(detail?.messages ?? []);
        setTotal(result.total);
      } catch (err) {
        if (requestId !== messageRequestRef.current) return;
        setError(err instanceof Error ? err.message : '加载消息失败');
      } finally {
        if (requestId === messageRequestRef.current) setMsgLoading(false);
      }
    },
    [page, role, selectedAccountId, selectedUserId],
  );

  const sessionRequestRef = useRef(0);
  const loadSessions = useCallback(async () => {
    const requestId = ++sessionRequestRef.current;
    setSessionsLoading(true);
    try {
      const result = await admin.chatSessions({
        user_id: selectedUserId || undefined,
        account_id: selectedAccountId || undefined,
        limit: SESSION_FETCH_LIMIT,
      });
      if (requestId !== sessionRequestRef.current) return;
      setSessions(result.sessions);
      setSessionsTotal(result.total);
      setSelectedSessionId((current) => {
        if (
          current &&
          result.sessions.some((session) => session.id === current)
        ) {
          return current;
        }
        if (
          initialSessionIdRef.current &&
          result.sessions.some(
            (session) => session.id === initialSessionIdRef.current,
          )
        ) {
          const next = initialSessionIdRef.current;
          initialSessionIdRef.current = '';
          return next;
        }
        initialSessionIdRef.current = '';
        return result.sessions[0]?.id || '';
      });
    } catch (err) {
      if (requestId !== sessionRequestRef.current) return;
      setError(err instanceof Error ? err.message : '加载网页会话失败');
      setSessions([]);
      setSessionsTotal(0);
      setSelectedSessionId('');
    } finally {
      if (requestId === sessionRequestRef.current) setSessionsLoading(false);
    }
  }, [selectedAccountId, selectedUserId]);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    void loadAccounts(selectedUserId);
    if (prevUserIdRef.current !== selectedUserId) {
      setSelectedAccountId('');
      setSelectedSessionId('');
      setPage(0);
    }
    prevUserIdRef.current = selectedUserId;
  }, [loadAccounts, selectedUserId]);

  useEffect(() => {
    if (prevAccountIdRef.current !== selectedAccountId) {
      setSelectedSessionId('');
      setPage(0);
    }
    prevAccountIdRef.current = selectedAccountId;
  }, [selectedAccountId]);

  useEffect(() => {
    if (loading) return;
    void loadSessions();
  }, [loadSessions, loading]);

  useEffect(() => {
    if (loading) return;
    if (!selectedSessionId) {
      setMessages([]);
      setFullMessages([]);
      setTotal(0);
      return;
    }
    void loadMessages(selectedSessionId);
    return () => {
      messageRequestRef.current += 1;
    };
  }, [loadMessages, loading, selectedSessionId]);

  useEffect(() => {
    replaceMessagesQuery({
      userId: selectedUserId,
      accountId: selectedAccountId,
      sessionId: selectedSessionId,
    });
  }, [selectedAccountId, selectedSessionId, selectedUserId]);

  const filteredSessions = debouncedSearchText
    ? sessions.filter(
        (session) =>
          session.title
            .toLowerCase()
            .includes(debouncedSearchText.toLowerCase()) ||
          session.account_name
            .toLowerCase()
            .includes(debouncedSearchText.toLowerCase()) ||
          (session.owner_phone || '').includes(debouncedSearchText) ||
          session.last_message_preview
            ?.toLowerCase()
            .includes(debouncedSearchText.toLowerCase()),
      )
    : sessions;

  const totalPages = Math.ceil(total / SESSION_MESSAGE_PAGE_SIZE);

  const handleRefresh = useCallback(() => {
    setError('');
    void loadSessions();
    if (selectedSessionId) {
      void loadMessages(selectedSessionId);
    }
  }, [loadMessages, loadSessions, selectedSessionId]);

  return (
    <>
      {loading ? (
        <div className="flex justify-center py-20">
          <Loader2 size={20} className="animate-spin text-muted" />
        </div>
      ) : error ? (
        <div className="text-center py-20">
          <p className="text-[13px] text-error">{error}</p>
          <button className="desk-button mt-3" onClick={handleRefresh}>
            重试
          </button>
        </div>
      ) : (
        <>
          <div className="desk-stack">
            <PageHeading
              title="消息管理"
              icon={MessagesSquare}
              onRefresh={handleRefresh}
              busy={sessionsLoading || msgLoading}
            ></PageHeading>
            <section
              className="desk-panel desk-inbox"
              data-reading={reading && !!selectedSession}
            >
              <div className="desk-session-list">
                <div className="desk-sessions-filter">
                  <div className="desk-actions">
                    <select
                      value={selectedUserId}
                      aria-label="按用户查看"
                      onChange={(e) => setSelectedUserId(e.target.value)}
                      className="h-8 px-2 rounded-md border border-hairline bg-canvas text-[13px] focus:outline-none cursor-pointer max-w-[200px]"
                    >
                      <option value="">全部用户</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.phone}
                        </option>
                      ))}
                    </select>

                    {selectedUserId && accounts.length > 0 && (
                      <select
                        value={selectedAccountId}
                        aria-label="按账号查看"
                        onChange={(e) => setSelectedAccountId(e.target.value)}
                        className="h-8 px-2 rounded-md border border-hairline bg-canvas text-[13px] focus:outline-none cursor-pointer max-w-[200px]"
                      >
                        <option value="">全部账号</option>
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    )}

                    <span className="desk-muted">
                      {filteredSessions.length} / {sessionsTotal}
                    </span>
                  </div>
                  <AdminSearchInput
                    value={searchText}
                    onValueChange={setSearchText}
                    placeholder="搜索会话、手机号或摘要"
                    aria-label="搜索会话"
                  />
                </div>
                {sessionsLoading ? (
                  <div className="flex justify-center py-10">
                    <Loader2 size={16} className="animate-spin text-muted" />
                  </div>
                ) : filteredSessions.length === 0 ? (
                  <div className="text-center py-10">
                    <MonitorSmartphone
                      size={20}
                      className="mx-auto mb-2 text-muted"
                    />
                    <p className="text-[12px] text-muted">
                      {debouncedSearchText ? '无匹配会话' : '暂无网页会话'}
                    </p>
                  </div>
                ) : (
                  <div className="desk-sessions">
                    {filteredSessions.map((session) => {
                      const active = session.id === selectedSessionId;
                      return (
                        <button
                          key={session.id}
                          onClick={() => {
                            setSelectedSessionId(session.id);
                            setMessageQuery('');
                            setReading(true);
                            setPage(0);
                          }}
                          aria-current={active ? 'true' : undefined}
                          className="desk-session"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 min-w-0">
                                <p className="text-[13px] font-medium truncate">
                                  <MessageCircle
                                    size={14}
                                    aria-hidden
                                    className="inline-block mr-1.5 align-[-2px] text-muted"
                                  />
                                  {session.title || '未命名会话'}
                                </p>
                                {session.deleted_at ? <DeletedBadge /> : null}
                              </div>
                              <p className="text-[11px] text-muted mt-0.5 truncate">
                                {session.account_name}
                                {session.owner_phone
                                  ? ` · ${session.owner_phone}`
                                  : ''}
                              </p>
                            </div>
                            <span className="text-[10px] text-muted shrink-0">
                              {session.message_count} 条
                            </span>
                          </div>
                          <p className="text-[12px] text-muted mt-2 line-clamp-1">
                            {session.last_message_preview || '暂无消息'}
                          </p>
                          <p className="text-[10px] text-muted mt-2">
                            更新于{' '}
                            {formatDateTime(
                              session.last_message_at || session.updated_at,
                            )}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="desk-reader">
                {!selectedSession ? (
                  <div className="text-center py-16">
                    <MonitorSmartphone
                      size={26}
                      className="mx-auto mb-3 text-muted"
                    />
                    <p className="text-[13px] text-muted">选择会话查看消息</p>
                  </div>
                ) : (
                  <>
                    <div className="desk-reader-top">
                      <div className="desk-actions">
                        <button
                          type="button"
                          className="desk-return"
                          aria-label="返回会话"
                          onClick={() => setReading(false)}
                        >
                          <ChevronLeft size={18} />
                        </button>
                        <div className="flex-1 min-w-0">
                          <h3 className="truncate font-semibold">
                            {selectedSession.title || '未命名会话'}
                          </h3>
                          <p className="text-xs text-muted mt-1">
                            {selectedSession.owner_phone ||
                              selectedSession.account_name}{' '}
                            · {selectedSession.message_count} 条消息{' '}
                            <AdminCopyButton text={selectedSession.id} />
                            {selectedSession.deleted_at && <DeletedBadge />}
                          </p>
                        </div>
                        {role === 'owner' && (
                          <button
                            className="desk-button"
                            onClick={() =>
                              setDetailSessionId(selectedSession.id)
                            }
                          >
                            <Eye size={15} />
                            完整详情
                          </button>
                        )}
                      </div>
                      <AdminSearchInput
                        value={messageQuery}
                        onValueChange={setMessageQuery}
                        placeholder="在本页消息中搜索"
                        aria-label="搜索消息"
                      />
                    </div>
                    <div
                      className="desk-transcript"
                      key={selectedSession.id + page}
                    >
                      {msgLoading ? (
                        <div className="flex justify-center py-16">
                          <Loader2
                            size={16}
                            className="animate-spin text-muted"
                          />
                        </div>
                      ) : (
                        <MessageTimeline
                          messages={messages}
                          fullMessages={fullMessages}
                          searchText={messageQuery.trim()}
                          emptyText={
                            messageQuery
                              ? '当前会话无匹配消息'
                              : '当前会话暂无消息'
                          }
                        />
                      )}
                    </div>
                  </>
                )}
                {selectedSession && totalPages > 1 ? (
                  <div className="flex items-center justify-center gap-3 py-2">
                    <button
                      onClick={() =>
                        setPage((p) => Math.min(totalPages - 1, p + 1))
                      }
                      disabled={page >= totalPages - 1}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-hairline text-[13px] text-muted hover:text-ink disabled:opacity-30 cursor-pointer transition-colors"
                    >
                      <ChevronLeft size={14} />
                      <span>更早</span>
                    </button>
                    <span className="text-[13px] text-muted">
                      {page + 1} / {totalPages}
                    </span>
                    <button
                      onClick={() => setPage((p) => Math.max(0, p - 1))}
                      disabled={page === 0}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-hairline text-[13px] text-muted hover:text-ink disabled:opacity-30 cursor-pointer transition-colors"
                    >
                      <span>更近</span>
                      <ChevronRight size={14} />
                    </button>
                  </div>
                ) : null}
              </div>
            </section>
          </div>
        </>
      )}
      {role === 'owner' && detailSessionId ? (
        <AdminSessionDetailModal
          sessionId={detailSessionId}
          onClose={() => setDetailSessionId('')}
        />
      ) : null}
    </>
  );
}

export default function AdminMessagesPage() {
  return (
    <Suspense>
      <AdminMessagesContent />
    </Suspense>
  );
}
