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
  const [{ hasMoreOlder, loadingOlder }, dispatchPagination] = useReducer(
    paginationReducer,
    { hasMoreOlder: false, loadingOlder: false },
  );
  const loadingOlderRef = useRef(false);
  const hasMoreOlderRef = useRef(false);
  const prependAnchorRef = useRef<{ height: number; top: number } | null>(null);
  useEffect(() => {
    hasMoreOlderRef.current = hasMoreOlder;
  }, [hasMoreOlder]);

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
