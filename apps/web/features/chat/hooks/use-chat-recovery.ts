'use client';
import {
  useEffect,
  useCallback,
  useState,
  useRef,
  type RefObject,
} from 'react';
import { shouldPollChatMessages } from '../utils/polling';
const CHAT_POLL_INTERVAL_MS = 1200;
const REPLY_SILENCE_THRESHOLD_MS = 60_000;
const REPLY_SILENCE_CHECK_INTERVAL_MS = 5_000;

export function useChatRecovery({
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
}: {
  selectedSession: string;
  selectedSessionRevision: number;
  isPending: boolean;
  processing: boolean;
  awaitingRefresh: boolean;
  activeSessionRef: RefObject<string>;
  sessionVisitRef: RefObject<number>;
  processingRef: RefObject<boolean>;
  awaitingRefreshRef: RefObject<boolean>;
  lastStreamProgressAtRef: RefObject<number | null>;
  streamConnectedRef: RefObject<boolean>;
  lastStreamEventAtRef: RefObject<number | null>;
  loadMessages: (id: string, options: { background: true }) => Promise<unknown>;
}) {
  const [replySlow, setReplySlow] = useState(false);
  const pollingVisitRef = useRef<number | null>(null);
  const lastPollAtRef = useRef<number | null>(null);

  useEffect(() => {
    lastPollAtRef.current = null;
  }, [selectedSession, selectedSessionRevision]);
  const pollMessages = useCallback(async () => {
    const sessionId = selectedSession;
    const visit = sessionVisitRef.current;
    if (
      !sessionId ||
      sessionId !== activeSessionRef.current ||
      pollingVisitRef.current === visit ||
      document.visibilityState === 'hidden' ||
      (!processingRef.current && !awaitingRefreshRef.current)
    ) {
      return;
    }

    const now = Date.now();
    if (
      !shouldPollChatMessages({
        now,
        lastPollAt: lastPollAtRef.current,
        lastProgressAt: lastStreamProgressAtRef.current,
        streamConnected: streamConnectedRef.current,
      })
    )
      return;

    lastPollAtRef.current = now;
    pollingVisitRef.current = visit;
    try {
      await loadMessages(sessionId, { background: true });
    } finally {
      if (pollingVisitRef.current === visit) pollingVisitRef.current = null;
    }
  }, [
    loadMessages,
    selectedSession,
    activeSessionRef,
    sessionVisitRef,
    processingRef,
    awaitingRefreshRef,
    lastStreamProgressAtRef,
    streamConnectedRef,
  ]);

  useEffect(() => {
    if (!selectedSession || (!processing && !awaitingRefresh)) return;

    void pollMessages();

    const intervalId = window.setInterval(() => {
      void pollMessages();
    }, CHAT_POLL_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [awaitingRefresh, selectedSession, pollMessages, processing]);

  useEffect(() => {
    if (!isPending) {
      setReplySlow(false);
      return;
    }

    const checkSilence = () => {
      const lastAt = lastStreamEventAtRef.current ?? Date.now();
      setReplySlow(Date.now() - lastAt >= REPLY_SILENCE_THRESHOLD_MS);
    };
    checkSilence();
    const intervalId = window.setInterval(
      checkSilence,
      REPLY_SILENCE_CHECK_INTERVAL_MS,
    );

    return () => {
      window.clearInterval(intervalId);
    };
  }, [isPending, lastStreamEventAtRef]);

  useEffect(() => {
    if (!selectedSession) return;

    const handleWindowFocus = () => {
      void pollMessages();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void pollMessages();
      }
    };

    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [selectedSession, pollMessages]);

  return { replySlow, setReplySlow };
}
