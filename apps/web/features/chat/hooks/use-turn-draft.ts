'use client';
import { useEffect, useState } from 'react';
import {
  validTurnLimit,
  type MemoryPermission,
  type ChartMode,
} from '@fateclaw/contracts/chat';
import { useChatDraft } from './use-chat-draft';

/** Scope each persisted choice by account and, except for the fee cap, session. */
export function useTurnDraft(
  userId: string | undefined,
  selectedSession: string,
) {
  const { input, setInput, takeDraft, restoreDraft, adoptDraft } = useChatDraft(
    { userId: userId, sessionId: selectedSession },
  );
  const { input: pendingText, setInput: setPendingText } = useChatDraft({
    userId: userId,
    sessionId: 'clarify:' + selectedSession,
  });
  // Upgrade an unsent local questionnaire to an editable draft exactly once.
  // Previously submitted questions have replyId and must never be replayed.
  useEffect(() => {
    if (!pendingText) return;
    try {
      const draft = JSON.parse(pendingText);
      if (
        !draft?.replyId &&
        typeof draft?.question === 'string' &&
        draft.question
      )
        setInput((current) =>
          !current || current === draft.question
            ? draft.question
            : draft.question + '\n' + current,
        );
    } catch {
      /* Discard an unreadable obsolete draft. */
    }
    setPendingText('');
  }, [pendingText, setInput, setPendingText]);
  const { input: dismissedQuestion, setInput: dismissQuestion } = useChatDraft({
    userId: userId,
    sessionId: 'dismissed-question:' + selectedSession,
  });
  const { input: rawLimit, setInput: setRawLimit } = useChatDraft({
    userId: userId,
    sessionId: 'settings:turn-limit',
  });
  const maxChargeCoins = rawLimit ? Number(rawLimit) : undefined;
  const invalidLimit =
    maxChargeCoins !== undefined && !validTurnLimit(maxChargeCoins);
  // Single-use write permissions never survive a page reload or identity change.
  const [memoryAction, allowMemory] = useState<MemoryPermission>();
  const { input: mode, setInput: saveMode } = useChatDraft({
    userId: userId,
    sessionId: 'chart-mode:' + selectedSession,
  });
  const chartMode: ChartMode | undefined = mode
    ? mode === 'new'
      ? 'new'
      : 'read'
    : undefined;
  const { input: memoryFlag, setInput: setMemoryFlag } = useChatDraft({
    userId: userId,
    sessionId: 'memory:skip:' + selectedSession,
  });
  const skipMemory =
    memoryFlag === '1' || selectedSession.startsWith('session-temp-');

  return {
    input,
    setInput,
    takeDraft,
    restoreDraft,
    adoptDraft,
    dismissedQuestion,
    dismissQuestion,
    rawLimit,
    setRawLimit,
    maxChargeCoins,
    invalidLimit,
    memoryAction,
    allowMemory,
    saveMode,
    chartMode,
    setMemoryFlag,
    skipMemory,
  };
}
