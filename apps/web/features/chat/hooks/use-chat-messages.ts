'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';

import {
  chatSessionsApi,
  type ChatSession,
  type ChatSessionSendOptions,
  type ChatSessionStreamEvent,
  type Message,
} from '../api';
import { ReceiptPending } from '../utils/outbox';
import { acknowledgeSubmission } from '../utils/submission';
import { replayCursor, type TurnEvent } from '../utils/turn-replay';
import { openChatStream } from '../utils/chat-stream';
import { useChatRun } from './use-chat-run';
import { useChatStreamMessages } from './use-chat-stream-messages';
import { useChatViewport } from './use-chat-viewport';
import { areMessagesEqual, isNearBottom } from '../utils/display';
import { useChatNotices } from './use-chat-notices';
import { useChatRecovery } from './use-chat-recovery';
import { useOlderMessages } from './use-older-messages';
import {
  AI_CHAT_RECONNECTING_MESSAGE,
  DEFAULT_AI_CHAT_ERROR_MESSAGE,
  isRecoverableChatSendInterruption,
  getAiChatSendErrorMessage,
  getAiChatStreamErrorMessage,
  normalizeMessageMetadata,
  withoutReconnectNoticeMessages,
  sendChatSessionMessageWithOptions,
} from '../utils/send-status';
export {
  isRecoverableChatSendInterruption,
  getAiChatSendErrorMessage,
  getAiChatStreamErrorMessage,
  sendChatSessionMessageWithOptions,
} from '../utils/send-status';
import {
  CHAT_MESSAGE_PAGE_SIZE,
  fetchRecentMessageWindow,
  mergeStreamingTurnMessages,
  reconcileMessagePage,
} from '../utils/message-history';
import { getChatTurnOutcome } from '../utils/run-state';
import { sanitizeToolPath } from '../utils/tool-path';

const DEFAULT_AI_CHAT_SESSION_TITLE = '未设置标题';
const MESSAGE_PAGE_SIZE = CHAT_MESSAGE_PAGE_SIZE;
export type ChatMessageSendOptions = ChatSessionSendOptions;
export { getAiChatStreamReconnectDelay } from '../utils/chat-stream';
export { mergeStreamingMessageUpdates } from './use-chat-stream-messages';

type LoadMessagesResult =
  | {
      ok: true;
      active: true;
      messages: Message[];
      processing: boolean;
    }
  | {
      ok: true;
      active: false;
    }
  | {
      ok: false;
    };

interface LoadedSessionMetaState {
  loadedSessionId: string;
  continuationBlocked: boolean;
  continuationBlockMessage: string;
}

type LoadedSessionMetaAction =
  | { type: 'loaded'; sessionId: string; blocked: boolean; message: string }
  | { type: 'reset' };

const INITIAL_LOADED_SESSION_META: LoadedSessionMetaState = {
  loadedSessionId: '',
  continuationBlocked: false,
  continuationBlockMessage: '',
};

function loadedSessionMetaReducer(
  _state: LoadedSessionMetaState,
  action: LoadedSessionMetaAction,
): LoadedSessionMetaState {
  switch (action.type) {
    case 'loaded':
      return {
        loadedSessionId: action.sessionId,
        continuationBlocked: action.blocked,
        continuationBlockMessage: action.message,
      };
    case 'reset':
      return INITIAL_LOADED_SESSION_META;
  }
}

interface RequestStatusState {
  loading: boolean;
  sending: boolean;
  liveRequestId?: string;
}

type RequestStatusAction =
  | { type: 'set-loading'; value: boolean }
  | { type: 'set-sending'; value: boolean }
  | { type: 'admitted'; requestId?: string }
  | { type: 'reset' };

function requestStatusReducer(
  state: RequestStatusState,
  action: RequestStatusAction,
): RequestStatusState {
  switch (action.type) {
    case 'set-loading':
      return { ...state, loading: action.value };
    case 'set-sending':
      return {
        ...state,
        sending: action.value,
        liveRequestId: action.value ? undefined : state.liveRequestId,
      };
    case 'admitted':
      return { ...state, liveRequestId: action.requestId };
    case 'reset':
      return { loading: false, sending: false };
  }
}

export function useChatMessages({
  userId,
  chatAvailable,
  selectedSession,
  selectedSessionRevision,
  sessions,
  createSession,
  touchSession,
}: {
  userId?: string;
  chatAvailable: boolean;
  selectedSession: string;
  selectedSessionRevision: number;
  sessions: ChatSession[];
  createSession: (
    onCreated?: (session: ChatSession) => void,
  ) => Promise<ChatSession | null>;
  touchSession: (sessionId: string, patch: Partial<ChatSession>) => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [stopping, setStopping] = useState(false);
  const stoppingRef = useRef(false);
  const admissionRef = useRef<Promise<void> | null>(null);
  const activeSendOperationRef = useRef<{
    sessionId: string;
    admission: Promise<void>;
  } | null>(null);
  const historySessionRef = useRef('');
  const submissionBoundaryRef = useRef<{
    sessionId: string;
    knownIds: Set<string>;
  } | null>(null);
  const latestMessagesRequestRef = useRef(0);
  const foregroundLoadRequestRef = useRef<number | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [{ loading, sending, liveRequestId }, dispatchRequestStatus] =
    useReducer(requestStatusReducer, { loading: false, sending: false });
  const [processing, setProcessing] = useState(false);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const [
    { loadedSessionId, continuationBlocked, continuationBlockMessage },
    dispatchLoadedSessionMeta,
  ] = useReducer(loadedSessionMetaReducer, INITIAL_LOADED_SESSION_META);
  const [streamReconnectNonce, setStreamReconnectNonce] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastStreamProgressAtRef = useRef<number | null>(null);
  const streamConnectedRef = useRef(false);
  const recoverRef = useRef<((id: string) => void) | undefined>(undefined);
  const sendingRef = useRef(false);
  const processingRef = useRef(false);
  const awaitingRefreshRef = useRef(false);
  const databaseProcessingRef = useRef(false);
  const activeSessionRef = useRef('');
  const { run, runRef, transitionRun, acceptRunEvent } =
    useChatRun(activeSessionRef);
  const sessionsRef = useRef(sessions);
  const previousSelectedSessionRef = useRef('');
  const sessionVisitRef = useRef(0);
  const messagesRef = useRef<Message[]>([]);
  const creatingRef = useRef(false);
  const disconnectStreamRef = useRef<(() => void) | null>(null);
  const sendAbortControllerRef = useRef<AbortController | null>(null);
  const interruptedStreamSessionRef = useRef<string | null>(null);
  const lastStreamEventAtRef = useRef<number | null>(null);
  const isPending = sending || processing || awaitingRefresh || stopping;

  const activeContinuationBlocked = Boolean(
    selectedSession &&
    loadedSessionId === selectedSession &&
    continuationBlocked,
  );

  const isStreamInterrupted = useCallback(
    (sessionId: string) => interruptedStreamSessionRef.current === sessionId,
    [],
  );

  const closeStream = useCallback(() => {
    const disconnect = disconnectStreamRef.current;
    disconnectStreamRef.current = null;
    streamConnectedRef.current = false;
    lastStreamProgressAtRef.current = null;
    disconnect?.();
  }, []);

  const {
    getActiveStreamingMessageIds,
    flushStreamingMessageUpdates,
    resetStreamingMessageRefs,
    beginStreamingAssistantTurn,
    upsertStreamingAssistantMessage,
    upsertThinkingMessage,
    upsertToolTraceMessage,
    projectToolCall,
    finalizeRunningToolTraceMessages,
  } = useChatStreamMessages(setMessages, sessionsRef);

  const updateAwaitingRefresh = useCallback((next: boolean) => {
    awaitingRefreshRef.current = next;
    setAwaitingRefresh(next);
  }, []);

  const updateProcessing = useCallback((next: boolean) => {
    processingRef.current = next;
    setProcessing(next);
  }, []);

  useEffect(() => {
    sendingRef.current = sending;
  }, [sending]);

  useEffect(() => {
    processingRef.current = processing;
  }, [processing]);

  useEffect(() => {
    awaitingRefreshRef.current = awaitingRefresh;
  }, [awaitingRefresh]);

  useLayoutEffect(() => {
    activeSessionRef.current = selectedSession || '';
    sessionVisitRef.current += 1;
    resetStreamingMessageRefs();
  }, [selectedSession, selectedSessionRevision, resetStreamingMessageRefs]);

  useEffect(() => {
    sessionsRef.current = sessions;
  }, [sessions]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  const {
    hasMoreOlder,
    loadingOlder,
    prependAnchorRef,
    loadOlderMessages,
    resetPagination,
    setHasMore,
  } = useOlderMessages({
    activeSessionRef,
    sessionVisitRef,
    historySessionRef,
    messagesRef,
    scrollRef,
    setMessages,
  });
  const {
    followNewReply,
    resetFollowing,
    shouldAutoScrollRef,
    followingLatest,
    showScrollToLatest,
    scrollToLatest,
  } = useChatViewport({
    messages,
    isPending,
    scrollRef,
    prependAnchorRef,
    loadOlderMessages,
  });

  const loadMessages = useCallback(
    async (
      sessionId: string,
      loadOptions?: { background?: boolean },
    ): Promise<LoadMessagesResult> => {
      if (!sessionId) return { ok: false };

      const isBackground = loadOptions?.background ?? false;
      if (!isBackground) {
        dispatchRequestStatus({ type: 'set-loading', value: true });
      }

      const requestVersion = ++latestMessagesRequestRef.current;
      const visit = sessionVisitRef.current;
      const isCurrentVisit = () =>
        activeSessionRef.current === sessionId &&
        sessionVisitRef.current === visit;
      if (!isBackground) foregroundLoadRequestRef.current = requestVersion;
      try {
        const previousWindow =
          historySessionRef.current === sessionId ? messagesRef.current : [];
        const data = await fetchRecentMessageWindow(
          (before, beforeId) =>
            chatSessionsApi.messages(
              sessionId,
              MESSAGE_PAGE_SIZE,
              before,
              beforeId,
            ),
          previousWindow,
        );
        if (
          !isCurrentVisit() ||
          requestVersion !== latestMessagesRequestRef.current
        ) {
          return { ok: true, active: false };
        }

        setHistoryError(null);
        dispatchLoadedSessionMeta({
          type: 'loaded',
          sessionId,
          blocked: Boolean(data.continuation_blocked),
          message: data.continuation_block_message || '',
        });
        const stillProcessing =
          data.processing && !isStreamInterrupted(sessionId);
        databaseProcessingRef.current = stillProcessing;
        if (!isBackground) {
          setHasMore(data.messages.length >= MESSAGE_PAGE_SIZE);
        }

        const nextMessages = [...data.messages].reverse();
        for (const message of nextMessages)
          if (message.metadata?.submission_id)
            acknowledgeSubmission(
              userId,
              sessionId,
              message.metadata.submission_id,
            );
        const boundary =
          submissionBoundaryRef.current?.sessionId === sessionId
            ? submissionBoundaryRef.current
            : null;
        const outcome = getChatTurnOutcome(
          nextMessages,
          data.processing_request_id ?? runRef.current.requestId,
          boundary?.knownIds,
        );
        const preserveUnconfirmedSubmission = Boolean(
          boundary &&
          !outcome &&
          ['queued', 'running', 'syncing', 'stopping'].includes(
            runRef.current.phase,
          ) &&
          !nextMessages.some(
            (message) =>
              !message.is_bot_message && !boundary.knownIds.has(message.id),
          ),
        );
        const activeStreamingMessageIds = getActiveStreamingMessageIds();
        const streamingResolved =
          isBackground &&
          activeStreamingMessageIds.length > 0 &&
          outcome !== null;
        if (streamingResolved) {
          resetStreamingMessageRefs();
        }
        const canFollow =
          !isBackground ||
          !scrollRef.current ||
          shouldAutoScrollRef.current ||
          isNearBottom(scrollRef.current);

        setMessages((previous) => {
          if (!isCurrentVisit()) return previous;
          const refreshed =
            previousWindow.length > 0
              ? reconcileMessagePage(previous, nextMessages)
              : nextMessages;
          const visibleMessages = preserveUnconfirmedSubmission
            ? previous
            : isBackground && !streamingResolved && stillProcessing
              ? mergeStreamingTurnMessages(
                  refreshed,
                  previous,
                  activeStreamingMessageIds,
                )
              : refreshed;
          historySessionRef.current = sessionId;
          messagesRef.current = visibleMessages;

          return isBackground &&
            visibleMessages.length === 0 &&
            previous.length > 0
            ? previous
            : areMessagesEqual(previous, visibleMessages)
              ? previous
              : ((shouldAutoScrollRef.current = canFollow), visibleMessages);
        });
        updateProcessing(stillProcessing);
        const pendingOutcome = outcome;
        const needsReconciliation =
          !isStreamInterrupted(sessionId) &&
          !pendingOutcome &&
          ['queued', 'running', 'syncing'].includes(runRef.current.phase);
        updateAwaitingRefresh(
          (isBackground && stillProcessing) || needsReconciliation,
        );
        if (!isStreamInterrupted(sessionId) && !stoppingRef.current) {
          const requestId =
            data.processing_request_id ??
            runRef.current.requestId ??
            (!boundary
              ? [...nextMessages]
                  .reverse()
                  .find(
                    (message) =>
                      message.metadata?.kind === 'final' ||
                      message.metadata?.kind === 'error',
                  )?.metadata?.request_id
              : null);
          if (stillProcessing)
            transitionRun(
              sessionId,
              runRef.current.phase === 'running' ? 'running' : 'queued',
              requestId,
              runRef.current.error,
            );
          else if (outcome) transitionRun(sessionId, outcome, requestId);
          else if (
            runRef.current.phase === 'queued' ||
            runRef.current.phase === 'running' ||
            runRef.current.phase === 'syncing'
          ) {
            transitionRun(sessionId, 'syncing', requestId);
          }
        }
        if (
          stillProcessing &&
          data.processing_request_id &&
          (!isBackground || !streamConnectedRef.current)
        )
          recoverRef.current?.(data.processing_request_id);
        return {
          ok: true,
          active: true,
          messages: nextMessages,
          processing: stillProcessing,
        };
      } catch (error) {
        if (
          isCurrentVisit() &&
          requestVersion === latestMessagesRequestRef.current
        ) {
          setHistoryError(
            error instanceof Error ? error.message : '加载历史消息失败，请重试',
          );
        }
        return { ok: false };
      } finally {
        if (
          isCurrentVisit() &&
          foregroundLoadRequestRef.current === requestVersion
        ) {
          foregroundLoadRequestRef.current = null;
          dispatchRequestStatus({ type: 'set-loading', value: false });
        }
      }
    },
    [
      userId,
      setHasMore,
      getActiveStreamingMessageIds,
      isStreamInterrupted,
      resetStreamingMessageRefs,
      runRef,
      shouldAutoScrollRef,
      updateAwaitingRefresh,
      updateProcessing,
      transitionRun,
    ],
  );

  useEffect(() => {
    const previousSelectedSession = previousSelectedSessionRef.current;
    previousSelectedSessionRef.current = selectedSession;

    historySessionRef.current = '';
    foregroundLoadRequestRef.current = null;
    setHistoryError(null);
    const isCreatedSession =
      previousSelectedSession === '' &&
      activeSendOperationRef.current?.sessionId === selectedSession;
    if (!isCreatedSession && previousSelectedSession !== selectedSession) {
      activeSendOperationRef.current = null;
      dispatchRequestStatus({ type: 'reset' });
      sendingRef.current = false;
      stoppingRef.current = false;
      setStopping(false);
      interruptedStreamSessionRef.current = null;
      submissionBoundaryRef.current = null;
      transitionRun(selectedSession, 'idle', null);
      resetFollowing();
    }
    resetPagination();

    if (selectedSession) {
      updateProcessing(false);
      updateAwaitingRefresh(false);
      databaseProcessingRef.current = false;
      dispatchLoadedSessionMeta({ type: 'reset' });
      void loadMessages(selectedSession, {
        background:
          sendingRef.current &&
          (previousSelectedSession === selectedSession || isCreatedSession),
      });
      return;
    }

    setMessages([]);
    dispatchRequestStatus({ type: 'reset' });
    updateProcessing(false);
    updateAwaitingRefresh(false);
    databaseProcessingRef.current = false;
    dispatchLoadedSessionMeta({ type: 'reset' });
  }, [
    loadMessages,
    selectedSession,
    selectedSessionRevision,
    resetPagination,
    resetFollowing,
    transitionRun,
    updateAwaitingRefresh,
    updateProcessing,
  ]);

  const { replySlow, setReplySlow } = useChatRecovery({
    selectedSession,
    selectedSessionRevision,
    isPending,
    processing,
    awaitingRefresh,
    activeSessionRef,
    sessionVisitRef,
    processingRef,
    awaitingRefreshRef,
    lastStreamProgressAtRef,
    streamConnectedRef,
    lastStreamEventAtRef,
    loadMessages,
  });
  const { appendAssistantErrorMessage, appendReconnectNoticeMessage } =
    useChatNotices(activeSessionRef, sessionsRef, setMessages);
  const applyStreamEvent = useCallback(
    (
      sessionId: string,
      payload: Exclude<ChatSessionStreamEvent, { type: 'connected' }>,
    ) => {
      const request = acceptRunEvent(sessionId, payload);
      if (!request) return;
      if (request === 'new-request') {
        submissionBoundaryRef.current = null;
        void loadMessages(sessionId, { background: true });
      }

      lastStreamEventAtRef.current = Date.now();
      lastStreamProgressAtRef.current = lastStreamEventAtRef.current;
      if (
        !stoppingRef.current &&
        payload.type !== 'final' &&
        payload.type !== 'error'
      )
        transitionRun(sessionId, 'running', undefined, runRef.current.error);

      if (payload.type === 'turn_start') {
        beginStreamingAssistantTurn(payload.turnIndex);
        updateProcessing(true);
        return;
      }

      if (payload.type === 'agent_start') {
        updateProcessing(true);
        return;
      }

      if (payload.type === 'agent_end') {
        return;
      }

      if (
        payload.type === 'assistant_delta' ||
        payload.type === 'assistant_message'
      ) {
        const text =
          payload.type === 'assistant_delta' ? payload.snapshot : payload.text;
        if (!text.trim()) return;
        upsertStreamingAssistantMessage(
          sessionId,
          text,
          typeof payload.turnIndex === 'number'
            ? `turn-${payload.turnIndex}`
            : undefined,
          {
            kind: 'streaming',
            request_id: payload.requestId,
            reading: payload.reading,
          },
        );
        updateProcessing(true);
        return;
      }

      if (payload.type === 'thinking_delta') {
        upsertThinkingMessage(
          sessionId,
          payload.snapshot,
          typeof payload.turnIndex === 'number' ? payload.turnIndex : undefined,
        );
        updateProcessing(true);
        return;
      }

      if (payload.type === 'progress') {
        const metadata =
          payload.metadata &&
          typeof payload.metadata === 'object' &&
          !Array.isArray(payload.metadata)
            ? (payload.metadata as Record<string, unknown>)
            : null;
        if (metadata?.kind === 'thinking') {
          upsertThinkingMessage(
            sessionId,
            payload.text,
            typeof metadata.turn_index === 'number'
              ? metadata.turn_index
              : undefined,
          );
          updateProcessing(true);
          return;
        }
        if (metadata?.kind === 'tool_trace') {
          const toolCallId =
            typeof metadata.tool_call_id === 'string'
              ? metadata.tool_call_id
              : `progress-${payload.timestamp ?? Date.now()}`;
          const toolName =
            typeof metadata.tool_name === 'string'
              ? metadata.tool_name
              : 'tool';
          const status =
            metadata.tool_status === 'completed' ||
            metadata.tool_status === 'failed' ||
            metadata.tool_status === 'running'
              ? metadata.tool_status
              : 'running';
          upsertToolTraceMessage(sessionId, payload.text, {
            key: toolCallId,
            toolName,
            status,
            path:
              typeof metadata.tool_path === 'string'
                ? sanitizeToolPath(metadata.tool_path)
                : undefined,
          });
          updateProcessing(true);
          return;
        }
        updateProcessing(true);
        return;
      }

      if (
        payload.type === 'tool_start' ||
        payload.type === 'tool_update' ||
        payload.type === 'tool_end'
      ) {
        projectToolCall(sessionId, payload);
        updateProcessing(true);
        return;
      }

      if (payload.type === 'message') {
        void loadMessages(sessionId, { background: true });
        updateProcessing(true);
        return;
      }

      if (payload.type === 'final') {
        transitionRun(
          sessionId,
          stoppingRef.current ? 'stopping' : 'syncing',
          payload.requestId,
        );
        finalizeRunningToolTraceMessages(
          payload.status === 'error' ? 'failed' : 'completed',
        );
        if (payload.text.trim()) {
          upsertStreamingAssistantMessage(
            sessionId,
            payload.text,
            undefined,
            normalizeMessageMetadata(payload.metadata) ?? {
              kind: 'final',
              turn_complete: true,
            },
          );
        }
        flushStreamingMessageUpdates();
        updateProcessing(false);
        updateAwaitingRefresh(true);
        void loadMessages(sessionId, { background: true });
        return;
      }

      if (payload.type === 'error') {
        flushStreamingMessageUpdates();
        finalizeRunningToolTraceMessages('failed');
        const activeStreamingMessageIds = getActiveStreamingMessageIds();
        resetStreamingMessageRefs();
        appendAssistantErrorMessage(
          sessionId,
          getAiChatStreamErrorMessage(payload),
          { removeMessageIds: activeStreamingMessageIds },
        );
        transitionRun(
          sessionId,
          'failed',
          payload.requestId,
          getAiChatStreamErrorMessage(payload),
        );
        updateProcessing(false);
        updateAwaitingRefresh(false);
        return;
      }
    },
    [
      acceptRunEvent,
      appendAssistantErrorMessage,
      beginStreamingAssistantTurn,
      finalizeRunningToolTraceMessages,
      flushStreamingMessageUpdates,
      getActiveStreamingMessageIds,
      loadMessages,
      projectToolCall,
      resetStreamingMessageRefs,
      runRef,
      transitionRun,
      updateAwaitingRefresh,
      updateProcessing,
      upsertStreamingAssistantMessage,
      upsertThinkingMessage,
      upsertToolTraceMessage,
    ],
  );

  useEffect(() => {
    const sessionId = selectedSession;
    if (!sessionId) return;
    const visit = sessionVisitRef.current;

    const cursors = new Map<string, ReturnType<typeof replayCursor>>();
    const current = () =>
      sessionVisitRef.current === visit &&
      activeSessionRef.current === sessionId &&
      !isStreamInterrupted(sessionId);
    const cursor = (id: string) => {
      let value = cursors.get(id);
      if (!value) {
        value = replayCursor(id, (event: TurnEvent) => {
          if (current()) applyStreamEvent(sessionId, event);
        });
        cursors.set(id, value);
        if (cursors.size > 24) cursors.delete(cursors.keys().next().value!);
      }
      return value;
    };
    const recover = (id: string) => {
      if (!current() || !chatSessionsApi.turn) return;
      void cursor(id).resume(
        (after, epoch) => chatSessionsApi.turn(sessionId, id, after, epoch),
        () => {
          if (current()) void loadMessages(sessionId, { background: true });
        },
      );
    };
    recoverRef.current = recover;
    disconnectStreamRef.current = openChatStream(sessionId, {
      isCurrent: () =>
        sessionVisitRef.current === visit &&
        activeSessionRef.current === sessionId &&
        !isStreamInterrupted(sessionId),
      onConnected: () => {
        streamConnectedRef.current = true;
        const active = runRef.current;
        if (
          active.sessionId === sessionId &&
          active.requestId &&
          ['running', 'queued', 'syncing'].includes(active.phase)
        )
          recover(active.requestId);
        setMessages(withoutReconnectNoticeMessages);
      },
      onDisconnected: () => {
        streamConnectedRef.current = false;
        lastStreamProgressAtRef.current = null;
        if (
          sendingRef.current ||
          databaseProcessingRef.current ||
          awaitingRefreshRef.current
        ) {
          appendReconnectNoticeMessage(sessionId);
          updateAwaitingRefresh(true);
        }
      },
      onEvent: (event) => {
        if (!event.requestId || event.sequence === undefined)
          return applyStreamEvent(sessionId, event);
        const first = !cursors.has(event.requestId);
        if (
          first &&
          event.sequence > 1 &&
          event.type !== 'final' &&
          event.type !== 'error'
        )
          recover(event.requestId);
        cursor(event.requestId).receive(event);
      },
    });

    return () => {
      if (recoverRef.current === recover) recoverRef.current = undefined;
      for (const item of cursors.values()) item.close();
      closeStream();
      resetStreamingMessageRefs();
    };
  }, [
    appendReconnectNoticeMessage,
    applyStreamEvent,
    runRef,
    loadMessages,
    closeStream,
    isStreamInterrupted,
    selectedSession,
    selectedSessionRevision,
    resetStreamingMessageRefs,
    streamReconnectNonce,
    updateAwaitingRefresh,
  ]);

  const resetStreamingStateForInterrupt = useCallback(() => {
    sendAbortControllerRef.current?.abort();
    if (interruptedStreamSessionRef.current) closeStream();

    databaseProcessingRef.current = false;
    resetStreamingMessageRefs();
    sendingRef.current = false;
    dispatchRequestStatus({ type: 'set-sending', value: false });
    updateProcessing(false);
    updateAwaitingRefresh(false);
  }, [
    closeStream,
    resetStreamingMessageRefs,
    updateAwaitingRefresh,
    updateProcessing,
  ]);

  const stopGenerating = useCallback(async () => {
    if (stoppingRef.current) return false;
    const sessionId = activeSessionRef.current || selectedSession;
    if (!sessionId && !admissionRef.current) return false;
    const operation = activeSendOperationRef.current;
    let targetSessionId = sessionId;
    let targetVisit: number | null = null;
    let targetRequestId: string | null | undefined;
    stoppingRef.current = true;
    setStopping(true);
    transitionRun(sessionId, 'stopping');
    try {
      await (operation?.admission ?? admissionRef.current);
      const admittedSessionId = operation?.sessionId || sessionId;
      targetSessionId = admittedSessionId;
      if (
        !admittedSessionId ||
        activeSessionRef.current !== admittedSessionId ||
        (operation && activeSendOperationRef.current !== operation)
      )
        return false;
      targetVisit = sessionVisitRef.current;
      targetRequestId = runRef.current.requestId;
      if (!targetRequestId) {
        await loadMessages(admittedSessionId, { background: true });
        targetRequestId = runRef.current.requestId;
      }
      if (!targetRequestId) return false;
      await chatSessionsApi.cancel(admittedSessionId, targetRequestId);
      if (
        activeSessionRef.current !== admittedSessionId ||
        sessionVisitRef.current !== targetVisit ||
        runRef.current.requestId !== targetRequestId
      )
        return false;
      const requestId = targetRequestId;
      const outcome = getChatTurnOutcome(
        messagesRef.current,
        requestId,
        submissionBoundaryRef.current?.knownIds,
      );
      interruptedStreamSessionRef.current = outcome ? null : admittedSessionId;
      flushStreamingMessageUpdates();
      resetStreamingStateForInterrupt();
      activeSendOperationRef.current = null;
      transitionRun(admittedSessionId, outcome ?? 'stopped', requestId);
      inputRef.current?.focus();
      return true;
    } catch (error) {
      if (
        activeSessionRef.current === targetSessionId &&
        (targetVisit === null || sessionVisitRef.current === targetVisit) &&
        (targetRequestId === undefined ||
          runRef.current.requestId === targetRequestId)
      ) {
        const outcome = getChatTurnOutcome(
          messagesRef.current,
          runRef.current.requestId,
          submissionBoundaryRef.current?.knownIds,
        );
        if (outcome) {
          transitionRun(targetSessionId, outcome);
          return true;
        }
        transitionRun(
          targetSessionId,
          'running',
          undefined,
          error instanceof Error ? error.message : '停止失败，请重试',
        );
        updateAwaitingRefresh(true);
      }
      return false;
    } finally {
      if (
        activeSessionRef.current === targetSessionId &&
        (targetVisit === null || sessionVisitRef.current === targetVisit)
      ) {
        stoppingRef.current = false;
        setStopping(false);
      }
    }
  }, [
    selectedSession,
    loadMessages,
    transitionRun,
    flushStreamingMessageUpdates,
    resetStreamingStateForInterrupt,
    runRef,
    updateAwaitingRefresh,
  ]);

  const sendMessageWithOptions = useCallback(
    async (
      text: string,
      sendOptions?: ChatMessageSendOptions,
      onBoardRejected?: (reason: string) => void,
    ) => {
      const content = text.trim();
      if (!content) return false;
      if (isPending || sendingRef.current || stoppingRef.current) return false;
      if (activeContinuationBlocked) return false;
      if (!selectedSession && !chatAvailable) return false;

      const previousInterruptedSession = interruptedStreamSessionRef.current;
      interruptedStreamSessionRef.current = null;
      if (previousInterruptedSession) {
        setStreamReconnectNonce((value) => value + 1);
      }
      const abortController = new AbortController();
      sendAbortControllerRef.current = abortController;
      let finishAdmission!: () => void;
      const admission = new Promise<void>((resolve) => {
        finishAdmission = resolve;
      });
      admissionRef.current = admission;
      const operation = { sessionId: selectedSession, admission };
      activeSendOperationRef.current = operation;
      submissionBoundaryRef.current = {
        sessionId: selectedSession,
        knownIds: new Set(messagesRef.current.map((message) => message.id)),
      };
      const isCurrentOperation = () =>
        activeSendOperationRef.current === operation &&
        activeSessionRef.current === operation.sessionId;
      sendingRef.current = true;
      let sendingSessionId = selectedSession;
      transitionRun(sendingSessionId, 'queued', null);
      dispatchRequestStatus({ type: 'set-sending', value: true });
      shouldAutoScrollRef.current = true;
      lastStreamEventAtRef.current = Date.now();
      lastStreamProgressAtRef.current = null;
      setReplySlow(false);

      try {
        let sessionId = selectedSession;

        if (!sessionId) {
          if (creatingRef.current) return false;

          creatingRef.current = true;

          try {
            const newSession = await createSession((created) => {
              if (activeSendOperationRef.current !== operation) return;
              operation.sessionId = created.id;
              activeSessionRef.current = created.id;
              submissionBoundaryRef.current = {
                sessionId: created.id,
                knownIds: new Set(),
              };
              transitionRun(
                created.id,
                stoppingRef.current ? 'stopping' : 'queued',
                null,
              );
            });
            if (!newSession || activeSendOperationRef.current !== operation)
              return false;
            if (abortController.signal.aborted) return false;

            sessionId = newSession.id;
            sendingSessionId = sessionId;
            operation.sessionId = sessionId;
            activeSessionRef.current = sessionId;
            transitionRun(
              sessionId,
              stoppingRef.current ? 'stopping' : 'queued',
              null,
            );
            setMessages([]);
            shouldAutoScrollRef.current = true;
          } finally {
            creatingRef.current = false;
          }
        }

        const optimisticUser: Message = {
          id: `opt-user-${Date.now()}`,
          account_id:
            sessionsRef.current.find((session) => session.id === sessionId)
              ?.account_id ?? 'web',
          sender: '',
          sender_name: '',
          content,
          timestamp: new Date().toISOString(),
          is_from_me: false,
          is_bot_message: false,
          ...(sendOptions?.inputKind === 'user_pasted_board'
            ? {
                metadata: { kind: 'user_pasted_board' },
                tool_context: JSON.stringify([
                  {
                    skill:
                      'user-pasted-board::' + sendOptions.pastedBoard.category,
                    output: sendOptions.pastedBoard.content,
                  },
                ]),
              }
            : {}),
        };

        followNewReply();
        setMessages((previous) => [...previous, optimisticUser]);
        if (abortController.signal.aborted) return false;

        try {
          const { session_title: sessionTitle, request_id: requestId } =
            await sendChatSessionMessageWithOptions(
              chatSessionsApi.send,
              sessionId,
              content,
              sendOptions,
              { signal: abortController.signal, userId },
            );
          finishAdmission();
          if (!isCurrentOperation()) return true;
          dispatchRequestStatus({
            type: 'admitted',
            requestId: requestId ?? undefined,
          });
          if (!isStreamInterrupted(sessionId)) {
            transitionRun(
              sessionId,
              stoppingRef.current ? 'stopping' : 'queued',
              requestId ?? runRef.current.requestId,
            );
          }

          const refreshed = await loadMessages(sessionId, { background: true });
          if (!isCurrentOperation()) return true;
          if (!refreshed.ok) {
            appendReconnectNoticeMessage(sessionId);
            transitionRun(sessionId, 'syncing');
            updateAwaitingRefresh(true);
            return true;
          }
          if (!refreshed.active) {
            return true;
          }
          if (refreshed.processing) {
            updateAwaitingRefresh(true);
          }

          const currentSession = sessionsRef.current.find(
            (session) => session.id === sessionId,
          );
          touchSession(sessionId, {
            updated_at: new Date().toISOString(),
            title:
              sessionTitle ||
              currentSession?.title ||
              DEFAULT_AI_CHAT_SESSION_TITLE,
          });
          return true;
        } catch (error) {
          finishAdmission();
          if (error instanceof ReceiptPending) {
            if (isCurrentOperation()) {
              submissionBoundaryRef.current = null;
              updateAwaitingRefresh(false);
              updateProcessing(false);
              setMessages((previous) =>
                previous.filter((row) => row.id !== optimisticUser.id),
              );
              transitionRun(sessionId, 'idle', null);
            }
            return true;
          }
          if (!isCurrentOperation())
            return isRecoverableChatSendInterruption(error);
          if (abortController.signal.aborted) {
            updateProcessing(false);
            updateAwaitingRefresh(false);
            return false;
          }

          if (isRecoverableChatSendInterruption(error)) {
            const refreshed = await loadMessages(sessionId, {
              background: true,
            });
            if (!isCurrentOperation()) return true;
            if (!refreshed.ok) {
              appendReconnectNoticeMessage(sessionId);
              transitionRun(sessionId, 'syncing');
              updateAwaitingRefresh(true);
              return true;
            }
            if (!refreshed.active) {
              return true;
            }
            if (refreshed.processing) {
              updateAwaitingRefresh(true);
              return true;
            }
            if (
              getChatTurnOutcome(
                refreshed.messages,
                runRef.current.requestId,
                submissionBoundaryRef.current?.knownIds,
              )
            ) {
              return true;
            }
          }

          const errorMessage = getAiChatSendErrorMessage(error);
          if (errorMessage === AI_CHAT_RECONNECTING_MESSAGE) {
            appendReconnectNoticeMessage(sessionId);
            transitionRun(sessionId, 'syncing');
            updateAwaitingRefresh(true);
            return true;
          }
          if (sendOptions?.inputKind === 'user_pasted_board') {
            setMessages((previous) =>
              previous.filter((row) => row.id !== optimisticUser.id),
            );
            submissionBoundaryRef.current = null;
            updateAwaitingRefresh(false);
            transitionRun(sessionId, 'idle', null);
            onBoardRejected?.(errorMessage);
            return false;
          }
          appendAssistantErrorMessage(sessionId, errorMessage);
          transitionRun(sessionId, 'failed', undefined, errorMessage);
          return false;
        }
      } catch (error) {
        if (!isCurrentOperation()) return false;
        if (sendOptions?.inputKind === 'user_pasted_board') {
          submissionBoundaryRef.current = null;
          transitionRun(sendingSessionId, 'idle', null);
          if (error instanceof Error) onBoardRejected?.(error.message);
          return false;
        }
        transitionRun(sendingSessionId, 'failed');
        const errorMessage =
          error instanceof Error
            ? error.message
            : DEFAULT_AI_CHAT_ERROR_MESSAGE;
        appendAssistantErrorMessage(sendingSessionId, errorMessage);
        return false;
      } finally {
        finishAdmission();
        if (admissionRef.current === admission) admissionRef.current = null;
        if (sendAbortControllerRef.current === abortController) {
          sendAbortControllerRef.current = null;
        }
        if (isCurrentOperation()) {
          activeSendOperationRef.current = null;
          sendingRef.current = false;
          dispatchRequestStatus({ type: 'set-sending', value: false });
          inputRef.current?.focus();
        }
      }
    },
    [
      activeContinuationBlocked,
      setReplySlow,
      appendAssistantErrorMessage,
      appendReconnectNoticeMessage,
      chatAvailable,
      createSession,
      followNewReply,
      isPending,
      isStreamInterrupted,
      loadMessages,
      runRef,
      selectedSession,
      shouldAutoScrollRef,
      userId,
      touchSession,
      transitionRun,
      updateAwaitingRefresh,
      updateProcessing,
    ],
  );

  const sendMessage = useCallback(
    async (text: string) => sendMessageWithOptions(text),
    [sendMessageWithOptions],
  );

  const syncProgress = useCallback(async () => {
    if (!selectedSession || stoppingRef.current) return false;
    await loadMessages(selectedSession, { background: true });
    return activeSessionRef.current === selectedSession;
  }, [loadMessages, selectedSession]);

  const refreshMessages = useCallback(async () => {
    if (!selectedSession) {
      return;
    }
    await loadMessages(selectedSession, { background: false });
  }, [loadMessages, selectedSession]);

  return {
    messages,
    loading,
    liveRequestId,
    run,
    historyError,
    stopping,
    followingLatest,
    showScrollToLatest,
    scrollToLatest,
    sending: isPending,
    loadedSessionId,
    continuationBlocked: activeContinuationBlocked,
    continuationBlockMessage: activeContinuationBlocked
      ? continuationBlockMessage
      : '',
    hasMoreOlder,
    loadingOlder,
    loadOlderMessages,
    scrollRef,
    inputRef,
    sendMessage,
    sendMessageWithOptions,
    stopGenerating,
    refreshMessages,
    replySlow,
    syncProgress,
  };
}
