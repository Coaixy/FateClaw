'use client';
import { useEffect } from 'react';
import { validTurnLimit } from '@fateclaw/contracts/chat';
import { useChatDraft } from './use-chat-draft';

export function useTurnLimit(userId?: string) {
  const { input, setInput } = useChatDraft({
    userId,
    sessionId: 'settings:turn-limit',
  });
  const maxChargeCoins = input ? Number(input) : undefined;
  return {
    limit: input,
    setLimit: setInput,
    maxChargeCoins,
    invalidLimit:
      maxChargeCoins !== undefined && !validTurnLimit(maxChargeCoins),
  };
}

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
    } catch {}
    setPendingText('');
  }, [pendingText, setInput, setPendingText]);
  const { input: dismissedQuestion, setInput: dismissQuestion } = useChatDraft({
    userId: userId,
    sessionId: 'dismissed-question:' + selectedSession,
  });
  const { maxChargeCoins, invalidLimit } = useTurnLimit(userId);

  return {
    input,
    setInput,
    takeDraft,
    restoreDraft,
    adoptDraft,
    dismissedQuestion,
    dismissQuestion,
    maxChargeCoins,
    invalidLimit,
  };
}
