'use client';

import {
  createElement,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode, SetStateAction } from 'react';
import { usePathname, useRouter } from 'next/navigation';

import { chatSessionsApi, ChatSession } from '@/features/chat/api';
import type { ShareScopeDto } from '@fateclaw/contracts/chat';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { SessionShareDialog } from '@/components/ai-chat/session-share-dialog';
import {
  getAuthTokenSnapshot,
  isAuthTokenSnapshotCurrent,
} from '@/lib/auth-scoped-cache';

interface ChatSessionsContextValue {
  chatAvailable: boolean;
  sessions: ChatSession[];
  selectedSession: string;
  selectedSessionRevision: number;
  setSelectedSession: (id: string) => void;
  createSession: (
    onCreated?: (session: ChatSession) => void,
    temporary?: boolean,
  ) => Promise<ChatSession | null>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  archiveSession: (sessionId: string) => Promise<boolean>;
  archiveRevision: number;
  pendingArchiveIds: ReadonlySet<string>;
  shareSession: (sessionId: string) => void;
  touchSession: (sessionId: string, patch: Partial<ChatSession>) => void;
  loading: boolean;
}

const ChatSessionsContext = createContext<ChatSessionsContextValue | null>(
  null,
);
const EMPTY_SESSIONS: ChatSession[] = [];

type ArchiveStatus = 'pending' | 'archived' | 'failed';
type ArchiveListener = (
  sessionId: string,
  ownerId: string,
  status: ArchiveStatus,
) => void;

const pendingArchives = new Map<string, string>();
const archiveListeners = new Set<ArchiveListener>();

function readPendingArchives(ownerId: string): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const [sessionId, owner] of pendingArchives) {
    if (owner === ownerId) ids.add(sessionId);
  }
  return ids;
}

function publishArchiveStatus(
  sessionId: string,
  ownerId: string,
  status: ArchiveStatus,
) {
  archiveListeners.forEach((listener) => listener(sessionId, ownerId, status));
}

function mergeSessionPatch(
  sessions: ChatSession[],
  sessionId: string,
  patch: Partial<ChatSession>,
) {
  const target = sessions.find((session) => session.id === sessionId);
  if (!target) {
    if (
      patch.id === sessionId &&
      typeof patch.account_id === 'string' &&
      typeof patch.title === 'string' &&
      typeof patch.created_at === 'string' &&
      typeof patch.updated_at === 'string'
    ) {
      return [
        patch as ChatSession,
        ...sessions.filter((session) => session.id !== sessionId),
      ];
    }
    return sessions;
  }

  const nextSession = { ...target, ...patch };
  return [
    nextSession,
    ...sessions.filter((session) => session.id !== sessionId),
  ];
}

function updateSessionTitle(
  sessions: ChatSession[],
  sessionId: string,
  title: string,
) {
  return sessions.map((session) =>
    session.id === sessionId ? { ...session, title } : session,
  );
}

function readSelectedSessionFromUrl() {
  if (typeof window === 'undefined') {
    return '';
  }
  return new URLSearchParams(window.location.search).get('sid') || '';
}

export function isAiChatPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const normalizedPathname = pathname.replace(/\/+$/, '');
  return normalizedPathname === '' || normalizedPathname === '/ai-chat';
}

export const PENDING_CHAT_INPUT_KEY = 'fateclaw:ai-chat:pending-input';

const NEW_CHAT_QUERY_KEY = 'new';

function buildNewChatTarget() {
  const nonce = `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 7)}`;
  return `/ai-chat?${NEW_CHAT_QUERY_KEY}=${nonce}`;
}

export function shouldClearChatSelection(args: {
  user: unknown;
  authLoading: boolean;
  hasToken: boolean;
}) {
  return !args.authLoading && !args.user && !args.hasToken;
}

export function ChatSessionsProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const token = getAuthTokenSnapshot();
  const archiveOwnerId = user?.id ?? token ?? '';

  const [sessionList, setSessionList] = useState(() => ({
    ownerId: archiveOwnerId,
    token,
    sessions: authLoading
      ? EMPTY_SESSIONS
      : (chatSessionsApi.readListSnapshot() ?? EMPTY_SESSIONS),
  }));
  const activeSessions =
    sessionList.ownerId === archiveOwnerId && sessionList.token === token
      ? sessionList.sessions
      : EMPTY_SESSIONS;
  const setActiveSessions = useCallback(
    (update: SetStateAction<ChatSession[]>) => {
      if (!isAuthTokenSnapshotCurrent(token)) return;
      setSessionList((previous) => {
        const sameOwner =
          previous.ownerId === archiveOwnerId && previous.token === token;
        const current = sameOwner ? previous.sessions : EMPTY_SESSIONS;
        const sessions =
          typeof update === 'function' ? update(current) : update;
        if (sameOwner && sessions === current) return previous;
        return { ownerId: archiveOwnerId, token, sessions };
      });
    },
    [archiveOwnerId, token],
  );
  const [pendingArchiveIds, setPendingArchiveIds] = useState<
    ReadonlySet<string>
  >(() => readPendingArchives(archiveOwnerId));
  const [archiveRevision, setArchiveRevision] = useState(0);
  const sessions = useMemo(
    () =>
      activeSessions.filter((session) => !pendingArchiveIds.has(session.id)),
    [activeSessions, pendingArchiveIds],
  );
  const [shareTarget, setShareTarget] = useState<{
    sessionId: string;
    ownerId: string;
  } | null>(null);
  const [selection, setSelection] = useState<{ id: string; revision: number }>({
    id: '',
    revision: 0,
  });
  const selectedSession = selection.id;
  const selectedSessionRevision = selection.revision;
  const [loading, setLoading] = useState(false);

  const latestSessionsRequestRef = useRef<Set<string> | null>(null);
  const selectionRef = useRef(selection);

  const applySelectedSession = useCallback((id: string) => {
    const next = { id, revision: selectionRef.current.revision + 1 };
    selectionRef.current = next;
    setSelection(next);
  }, []);

  useEffect(() => {
    const syncSelectedSession = () => {
      applySelectedSession(readSelectedSessionFromUrl());
    };

    syncSelectedSession();

    if (
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has(NEW_CHAT_QUERY_KEY)
    ) {
      window.history.replaceState(window.history.state, '', '/ai-chat');
    }

    window.addEventListener('popstate', syncSelectedSession);
    return () => window.removeEventListener('popstate', syncSelectedSession);
  }, [applySelectedSession]);

  const loadSessions = useCallback(async () => {
    if (authLoading) {
      return;
    }

    if (!user && !token) return;

    const cached = chatSessionsApi.readListSnapshot();
    if (cached !== undefined) {
      setActiveSessions(cached);
      setLoading(false);
      return;
    }

    const archivedDuringLoad = new Set<string>();
    latestSessionsRequestRef.current = archivedDuringLoad;
    setLoading(true);

    try {
      const list = await chatSessionsApi.list();
      if (
        latestSessionsRequestRef.current !== archivedDuringLoad ||
        !isAuthTokenSnapshotCurrent(token)
      ) {
        return;
      }
      setActiveSessions(
        list.filter((session) => !archivedDuringLoad.has(session.id)),
      );
    } catch {
    } finally {
      if (latestSessionsRequestRef.current === archivedDuringLoad) {
        latestSessionsRequestRef.current = null;
        setLoading(false);
      }
    }
  }, [authLoading, setActiveSessions, token, user]);

  const setSelectedSession = useCallback(
    (id: string) => {
      applySelectedSession(id);
      if (isAiChatPath(pathname)) {
        const target = id
          ? `/ai-chat?sid=${encodeURIComponent(id)}`
          : '/ai-chat';
        window.history.replaceState(window.history.state, '', target);
      } else {
        const target = id
          ? `/ai-chat?sid=${encodeURIComponent(id)}`
          : buildNewChatTarget();
        router.push(target);
      }
    },
    [applySelectedSession, pathname, router],
  );

  useEffect(() => {
    const syncPendingArchives = () =>
      setPendingArchiveIds(readPendingArchives(archiveOwnerId));

    const onArchiveStatus: ArchiveListener = (sessionId, ownerId, status) => {
      if (ownerId !== archiveOwnerId) return;
      if (status === 'archived') {
        latestSessionsRequestRef.current?.add(sessionId);
        setActiveSessions((previous) =>
          previous.filter((session) => session.id !== sessionId),
        );
        setArchiveRevision((revision) => revision + 1);
        if (selectionRef.current.id === sessionId) {
          setSelectedSession('');
        }
      }
      syncPendingArchives();
    };

    archiveListeners.add(onArchiveStatus);
    syncPendingArchives();
    return () => {
      archiveListeners.delete(onArchiveStatus);
    };
  }, [archiveOwnerId, setActiveSessions, setSelectedSession]);

  useEffect(() => {
    const hasToken = Boolean(token);
    if (shouldClearChatSelection({ user, authLoading, hasToken })) {
      latestSessionsRequestRef.current = null;
      setLoading(false);
      setActiveSessions([]);
      setShareTarget(null);
      applySelectedSession('');
      return;
    }

    if (!authLoading) void loadSessions();
    return () => {
      latestSessionsRequestRef.current = null;
    };
  }, [
    applySelectedSession,
    authLoading,
    loadSessions,
    setActiveSessions,
    token,
    user,
  ]);

  const createSession = useCallback(
    async (onCreated?: (session: ChatSession) => void, temporary = false) => {
      if (authLoading || (!user && !token)) {
        return null;
      }

      const revisionAtStart = selectionRef.current.revision;
      const session = await (temporary
        ? chatSessionsApi.create(undefined, true)
        : chatSessionsApi.create());
      if (temporary && !session.temporary)
        throw new Error('当前服务不支持临时对话');
      if (!isAuthTokenSnapshotCurrent(token)) return null;
      setActiveSessions((previous) => [
        session,
        ...previous.filter((item) => item.id !== session.id),
      ]);
      if (selectionRef.current.revision === revisionAtStart) {
        onCreated?.(session);
        setSelectedSession(session.id);
      }
      return session;
    },
    [authLoading, setActiveSessions, setSelectedSession, token, user],
  );

  const renameSession = useCallback(
    async (sessionId: string, title: string) => {
      const normalizedTitle = title.trim();
      if (!normalizedTitle) {
        throw new Error('标题不能为空');
      }

      await chatSessionsApi.update(sessionId, normalizedTitle);
      setActiveSessions((previous) =>
        updateSessionTitle(previous, sessionId, normalizedTitle),
      );
    },
    [setActiveSessions],
  );

  const archiveSession = useCallback(
    async (sessionId: string) => {
      if (pendingArchives.has(sessionId)) return false;
      pendingArchives.set(sessionId, archiveOwnerId);
      publishArchiveStatus(sessionId, archiveOwnerId, 'pending');

      let archived = false;
      try {
        await chatSessionsApi.archive(sessionId);
        archived = true;
        return true;
      } finally {
        pendingArchives.delete(sessionId);
        publishArchiveStatus(
          sessionId,
          archiveOwnerId,
          archived ? 'archived' : 'failed',
        );
      }
    },
    [archiveOwnerId],
  );

  const shareSession = useCallback(
    (sessionId: string) => {
      setShareTarget({ sessionId, ownerId: user?.id ?? '' });
    },
    [user?.id],
  );

  const createShare = useCallback(
    async (
      sessionId: string,
      scope: ShareScopeDto,
      digest: string,
      signal: AbortSignal,
    ) => {
      const result = await chatSessionsApi.share(sessionId, scope, digest, {
        signal,
      });
      if (!signal.aborted) {
        setActiveSessions((previous) =>
          previous.map((session) =>
            session.id === sessionId ? result.session : session,
          ),
        );
      }
      return result;
    },
    [setActiveSessions],
  );

  const closeShare = useCallback(() => {
    setShareTarget(null);
    void loadSessions();
  }, [loadSessions]);

  const touchSession = useCallback(
    (sessionId: string, patch: Partial<ChatSession>) => {
      setActiveSessions((previous) =>
        mergeSessionPatch(previous, sessionId, patch),
      );
    },
    [setActiveSessions],
  );

  const value = useMemo<ChatSessionsContextValue>(
    () => ({
      chatAvailable: !authLoading && Boolean(user || token),
      sessions,
      selectedSession,
      selectedSessionRevision,
      setSelectedSession,
      createSession,
      renameSession,
      archiveSession,
      archiveRevision,
      pendingArchiveIds,
      shareSession,
      touchSession,
      loading,
    }),
    [
      authLoading,
      user,
      token,
      sessions,
      selectedSession,
      selectedSessionRevision,
      setSelectedSession,
      createSession,
      renameSession,
      archiveSession,
      archiveRevision,
      pendingArchiveIds,
      shareSession,
      touchSession,
      loading,
    ],
  );

  return createElement(
    ChatSessionsContext.Provider,
    { value },
    children,
    shareTarget && !authLoading && shareTarget.ownerId === (user?.id ?? '')
      ? createElement(SessionShareDialog, {
          key: shareTarget.sessionId,
          sessionId: shareTarget.sessionId,
          createShare,
          onClose: closeShare,
        })
      : null,
  );
}

export function useChatSessions() {
  const context = useContext(ChatSessionsContext);
  if (!context) {
    throw new Error('useChatSessions 必须在 ChatSessionsProvider 内使用');
  }
  return context;
}
