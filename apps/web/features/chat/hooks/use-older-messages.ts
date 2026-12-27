'use client';
import {
  useEffect,
  useReducer,
  useRef,
  useCallback,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from 'react';
import { chatSessionsApi, type Message } from '../api';
import { CHAT_MESSAGE_PAGE_SIZE as MESSAGE_PAGE_SIZE } from '../utils/message-history';
/**
 * 上滑分页状态：是否还有更早消息、是否正在加载更早消息。两者同属一套翻页流程，
 * 切换会话时一起重置，用 reducer 单次 dispatch 收敛，避免级联重渲染。
 * 注意：与之并存的 hasMoreOlderRef / loadingOlderRef 仍由各自原有逻辑维护（供 scroll 事件同步读取）。
 */
interface PaginationState {
  hasMoreOlder: boolean;
  loadingOlder: boolean;
}

type PaginationAction =
  | { type: 'set-has-more'; value: boolean }
  | { type: 'older-start' }
  | { type: 'older-end' }
  | { type: 'reset' };

function paginationReducer(
  state: PaginationState,
  action: PaginationAction,
): PaginationState {
  switch (action.type) {
    case 'set-has-more':
      return { ...state, hasMoreOlder: action.value };
    case 'older-start':
      return { ...state, loadingOlder: true };
    case 'older-end':
      return { ...state, loadingOlder: false };
    case 'reset':
      return { hasMoreOlder: false, loadingOlder: false };
  }
}

export function useOlderMessages({
  activeSessionRef,
  sessionVisitRef,
  historySessionRef,
  messagesRef,
  scrollRef,
  setMessages,
}: {
  activeSessionRef: RefObject<string>;
  sessionVisitRef: RefObject<number>;
  historySessionRef: RefObject<string>;
  messagesRef: RefObject<Message[]>;
  scrollRef: RefObject<HTMLDivElement | null>;
  setMessages: Dispatch<SetStateAction<Message[]>>;
}) {
  // 上滑分页状态(hasMoreOlder/loadingOlder)合并到 reducer。
  const [{ hasMoreOlder, loadingOlder }, dispatchPagination] = useReducer(
    paginationReducer,
    { hasMoreOlder: false, loadingOlder: false },
  );
  // 加载更早消息的重入/可用状态镜像,供 scroll 事件同步读取。
  const loadingOlderRef = useRef(false);
  const hasMoreOlderRef = useRef(false);
  // 上滑插入前记录的滚动几何,用于插入后把视口锚回原位,避免跳动。
  const prependAnchorRef = useRef<{ height: number; top: number } | null>(null);
  useEffect(() => {
    hasMoreOlderRef.current = hasMoreOlder;
  }, [hasMoreOlder]);

  /**
   * 向更早翻页:以当前最早一条消息的 timestamp 作游标拉取上一页,前置插入。
   *
   * 通过 ref 读取重入/可用状态,可安全地由 scroll 事件高频触发。
   */
  const loadOlderMessages = useCallback(async () => {
    const sessionId = activeSessionRef.current;
    const visit = sessionVisitRef.current;
    if (
      !sessionId ||
      historySessionRef.current !== sessionId ||
      loadingOlderRef.current ||
      !hasMoreOlderRef.current
    ) {
      return;
    }
    // 列表按时间升序,[0] 即最早一条;以其 timestamp 作 before 游标(后端 timestamp < before)。
    const oldest = messagesRef.current[0];
    if (!oldest) return;

    loadingOlderRef.current = true;
    dispatchPagination({ type: 'older-start' });

    try {
      const data = await chatSessionsApi.messages(
        sessionId,
        MESSAGE_PAGE_SIZE,
        oldest.timestamp,
        oldest.id,
      );
      if (
        activeSessionRef.current !== sessionId ||
        sessionVisitRef.current !== visit
      )
        return;
      const olderMessages = [...data.messages].reverse();
      if (olderMessages.length === 0) {
        hasMoreOlderRef.current = false;
        dispatchPagination({ type: 'set-has-more', value: false });
        prependAnchorRef.current = null;
        return;
      }
      const scrollElement = scrollRef.current;
      prependAnchorRef.current = scrollElement
        ? { height: scrollElement.scrollHeight, top: scrollElement.scrollTop }
        : null;
      setMessages((previous) => {
        if (
          activeSessionRef.current !== sessionId ||
          sessionVisitRef.current !== visit
        )
          return previous;
        // Keep overlapping pages idempotent without replacing the current live tail.
        const existingIds = new Set(previous.map((message) => message.id));
        const merged = olderMessages.filter(
          (message) => !existingIds.has(message.id),
        );
        if (merged.length === 0) {
          prependAnchorRef.current = null;
          return previous;
        }
        const next = [...merged, ...previous];
        messagesRef.current = next;
        return next;
      });
      // 后端返回满一页即认为仍有更早消息。
      dispatchPagination({
        type: 'set-has-more',
        value: olderMessages.length >= MESSAGE_PAGE_SIZE,
      });
    } catch {
      if (
        activeSessionRef.current === sessionId &&
        sessionVisitRef.current === visit
      ) {
        prependAnchorRef.current = null;
      }
    } finally {
      if (
        activeSessionRef.current === sessionId &&
        sessionVisitRef.current === visit
      ) {
        loadingOlderRef.current = false;
        dispatchPagination({ type: 'older-end' });
      }
    }
  }, [
    activeSessionRef,
    sessionVisitRef,
    historySessionRef,
    messagesRef,
    scrollRef,
    setMessages,
  ]);

  const resetPagination = useCallback(() => {
    loadingOlderRef.current = false;
    hasMoreOlderRef.current = false;
    prependAnchorRef.current = null;
    dispatchPagination({ type: 'reset' });
  }, []);
  const setHasMore = useCallback((value: boolean) => {
    hasMoreOlderRef.current = value;
    dispatchPagination({ type: 'set-has-more', value });
  }, []);
  return {
    hasMoreOlder,
    loadingOlder,
    prependAnchorRef,
    loadOlderMessages,
    resetPagination,
    setHasMore,
  };
}
