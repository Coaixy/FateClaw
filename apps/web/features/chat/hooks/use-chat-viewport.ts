'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';

import type { Message } from '../api';
import { isNearBottom } from '../utils/display';

const OLDER_LOAD_THRESHOLD_PX = 120;
const SCROLL_IDLE_DELAY_MS = 1500;
// Leave the assistant byline and its process disclosure above the first line.
const REPLY_HEADER_PX = 52;

export function useChatViewport({
  messages,
  isPending,
  scrollRef,
  prependAnchorRef,
  loadOlderMessages,
}: {
  messages: Message[];
  isPending: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  prependAnchorRef: RefObject<{ height: number; top: number } | null>;
  loadOlderMessages: () => Promise<void>;
}) {
  const [followingLatest, setFollowingLatest] = useState(true);
  const [scrolling, setScrolling] = useState(false);
  const shouldAutoScrollRef = useRef(true);
  // A layout shift can fire a scroll event without a user gesture. Track
  // user intent separately so late fonts, charts and the keyboard don't
  // silently detach a reader who was following the latest message.
  const followResize = useRef(true);
  const autoScrollFrameRef = useRef<number | null>(null);
  const followMode = useRef<'latest' | 'new-reply' | 'reading'>('latest');

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;

    let scrollIdleTimeout: number | undefined;
    let sourceHasReturn = false;
    const pause = () => {
      followResize.current = false;
      sourceHasReturn = false;
    };
    const followReference = (event: Event) => {
      // A jump to the source is an explicit reading position. A queued
      // follow-tail frame or the bottom shortcut resizing must not undo it.
      pause();
      sourceHasReturn =
        event instanceof CustomEvent && !!event.detail?.hasReturn;
      followMode.current = 'reading';
      shouldAutoScrollRef.current = false;
      if (autoScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(autoScrollFrameRef.current);
        autoScrollFrameRef.current = null;
      }
    };
    const key = (event: KeyboardEvent) => {
      if (['PageUp', 'Home', 'ArrowUp'].includes(event.key)) pause();
    };
    const handleScroll = (event?: Event) => {
      // When a long answer first fills the screen, don't resume following
      // just because its next few lines are inside the usual bottom margin.
      const nearBottom =
        followMode.current === 'reading'
          ? element.scrollHeight - element.clientHeight - element.scrollTop <= 2
          : isNearBottom(element);
      if (event && followMode.current === 'reading' && nearBottom) {
        followMode.current = 'latest';
      } else if (event && followMode.current === 'new-reply' && !nearBottom) {
        followMode.current = 'latest';
      }
      if (
        event &&
        element.scrollHeight - element.clientHeight - element.scrollTop <= 2
      )
        followResize.current = true;
      shouldAutoScrollRef.current = nearBottom;
      setFollowingLatest((previous) =>
        previous === nearBottom ? previous : nearBottom,
      );
      if (event) {
        window.clearTimeout(scrollIdleTimeout);
        setScrolling(!nearBottom && !sourceHasReturn);
        if (!nearBottom && followMode.current !== 'reading') {
          scrollIdleTimeout = window.setTimeout(() => {
            setScrolling(false);
          }, SCROLL_IDLE_DELAY_MS);
        }
      }
      // 接近顶部且仍有更早消息时,自动加载上一页历史。
      if (element.scrollTop <= OLDER_LOAD_THRESHOLD_PX) {
        void loadOlderMessages();
      }
    };

    handleScroll();
    element.addEventListener('scroll', handleScroll);
    element.addEventListener('wheel', pause, { passive: true });
    element.addEventListener('touchmove', pause, { passive: true });
    element.addEventListener('pointerdown', pause);
    element.addEventListener('reading-jump', followReference);
    element.addEventListener('keydown', key);

    return () => {
      element.removeEventListener('scroll', handleScroll);
      element.removeEventListener('wheel', pause);
      element.removeEventListener('touchmove', pause);
      element.removeEventListener('pointerdown', pause);
      element.removeEventListener('reading-jump', followReference);
      element.removeEventListener('keydown', key);
      window.clearTimeout(scrollIdleTimeout);
    };
  }, [loadOlderMessages, scrollRef]);

  // 上滑加载更早消息后顶部增高,这里把滚动位置补偿回原视口,避免「加载即跳动」。
  // 与下方自动贴底互斥:上滑时用户不在底部,shouldAutoScrollRef 为 false。
  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current;
    if (!anchor || !scrollRef.current) return;
    prependAnchorRef.current = null;
    const element = scrollRef.current;
    // 维持「距底部距离」不变:新 scrollTop = 旧 scrollTop + 本次高度增量。
    element.scrollTop = anchor.top + (element.scrollHeight - anchor.height);
  }, [messages, prependAnchorRef, scrollRef]);

  const scheduleAutoScroll = useCallback(() => {
    if (autoScrollFrameRef.current !== null) return;

    autoScrollFrameRef.current = window.requestAnimationFrame(() => {
      autoScrollFrameRef.current = null;
      const element = scrollRef.current;
      if (
        !element ||
        !shouldAutoScrollRef.current ||
        followMode.current === 'reading'
      )
        return;
      // A restored questionnaire can be taller than a small viewport. Keep
      // its heading in view, including when loading directly from history.
      const question = element.querySelector<HTMLElement>('.lf-question');
      if (question) {
        const top =
          question.getBoundingClientRect().top -
          element.getBoundingClientRect().top;
        element.scrollTo({
          top: element.scrollTop + top - 6,
          behavior: 'instant',
        });
        return;
      }
      if (followMode.current === 'new-reply') {
        const answer = element.querySelector<HTMLElement>(
          '.chat-content > :last-child [data-lf-role="assistant"] .lf-message-body',
        );
        if (
          answer &&
          answer.offsetHeight > element.clientHeight - REPLY_HEADER_PX
        ) {
          const top =
            answer.getBoundingClientRect().top -
            element.getBoundingClientRect().top;
          followResize.current = false;
          followMode.current = 'reading';
          shouldAutoScrollRef.current = false;
          setFollowingLatest(false);
          setScrolling(true);
          element.scrollTo({
            top: element.scrollTop + top - REPLY_HEADER_PX,
            behavior: 'instant',
          });
          return;
        }
      }
      element.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
    });
  }, [scrollRef]);

  useLayoutEffect(() => {
    if (!scrollRef.current || !shouldAutoScrollRef.current) return;
    scheduleAutoScroll();
  }, [messages, scheduleAutoScroll, scrollRef]);

  useEffect(() => {
    if (!isPending || !scrollRef.current || !shouldAutoScrollRef.current)
      return;
    scheduleAutoScroll();
  }, [isPending, scheduleAutoScroll, scrollRef]);

  useEffect(
    () => () => {
      if (autoScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(autoScrollFrameRef.current);
        autoScrollFrameRef.current = null;
      }
    },
    [],
  );

  const hasMessages = messages.length > 0;
  useLayoutEffect(() => {
    const view = scrollRef.current;
    if (!view || !hasMessages || typeof ResizeObserver === 'undefined') return;
    const layout = view.querySelector('.chat-content');
    if (!layout) return;
    const resize = new ResizeObserver(() => {
      if (
        !followResize.current ||
        followMode.current === 'reading' ||
        prependAnchorRef.current
      )
        return;
      shouldAutoScrollRef.current = true;
      scheduleAutoScroll();
    });
    resize.observe(view);
    resize.observe(layout);
    return () => resize.disconnect();
  }, [hasMessages, scrollRef, prependAnchorRef, scheduleAutoScroll]);
  const resetFollowing = useCallback(() => {
    followResize.current = true;
    followMode.current = 'latest';
    shouldAutoScrollRef.current = true;
    setFollowingLatest(true);
    setScrolling(false);
  }, []);

  const followNewReply = useCallback(() => {
    resetFollowing();
    followMode.current = 'new-reply';
  }, [resetFollowing]);

  const scrollToLatest = useCallback(() => {
    resetFollowing();
    const element = scrollRef.current;
    element?.scrollTo({ top: element.scrollHeight, behavior: 'instant' });
  }, [resetFollowing, scrollRef]);

  return {
    followNewReply,
    resetFollowing,
    shouldAutoScrollRef,
    followingLatest,
    showScrollToLatest: scrolling && !followingLatest,
    scrollToLatest,
  };
}
