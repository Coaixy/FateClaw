'use client';
import {
  type RefObject,
  type Dispatch,
  type SetStateAction,
  useCallback,
  useRef,
} from 'react';
import type { Message } from '../api';
import { isThinkingMessage } from '@fateclaw/chat-ui/features/chat/utils/display';
import {
  AI_CHAT_RECONNECTING_MESSAGE,
  withoutReconnectNoticeMessages,
} from '../utils/send-status';

export function useChatNotices(
  activeSessionRef: RefObject<string>,
  setMessages: Dispatch<SetStateAction<Message[]>>,
) {
  const localMessageSequenceRef = useRef(0);
  const appendAssistantErrorMessage = useCallback(
    (
      sessionId: string,
      content: string,
      appendOptions?: { removeMessageIds?: string[] },
    ) => {
      if (activeSessionRef.current !== sessionId) return;
      const messageId = `opt-error-${Date.now()}-${localMessageSequenceRef.current}`;
      localMessageSequenceRef.current += 1;
      const removeMessageIdSet = new Set(appendOptions?.removeMessageIds ?? []);

      setMessages((previous) => {
        const visibleMessages =
          removeMessageIdSet.size > 0
            ? previous.filter(
                (message) =>
                  !removeMessageIdSet.has(message.id) ||
                  isThinkingMessage(message),
              )
            : previous;
        const latestMessage = visibleMessages[visibleMessages.length - 1];

        if (
          latestMessage?.role === 'assistant' &&
          latestMessage.metadata?.kind === 'error' &&
          latestMessage.content === content
        ) {
          return visibleMessages.length === previous.length
            ? previous
            : visibleMessages;
        }

        return [
          ...visibleMessages,
          {
            id: messageId,
            content,
            timestamp: new Date().toISOString(),
            role: 'assistant',
            metadata: {
              kind: 'error',
              turn_complete: true,
            },
          },
        ];
      });
    },
    [activeSessionRef, setMessages],
  );

  const appendReconnectNoticeMessage = useCallback(
    (sessionId: string) => {
      if (activeSessionRef.current !== sessionId) return;
      const messageId = `opt-reconnect-${Date.now()}-${localMessageSequenceRef.current}`;
      localMessageSequenceRef.current += 1;

      setMessages((previous) => {
        const visibleMessages = withoutReconnectNoticeMessages(previous);
        return [
          ...visibleMessages,
          {
            id: messageId,
            content: AI_CHAT_RECONNECTING_MESSAGE,
            timestamp: new Date().toISOString(),
            role: 'assistant',
            metadata: {
              kind: 'reconnecting',
            },
          },
        ];
      });
    },
    [activeSessionRef, setMessages],
  );

  return { appendAssistantErrorMessage, appendReconnectNoticeMessage };
}
