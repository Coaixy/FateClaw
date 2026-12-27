'use client';
import { useCallback, useMemo } from 'react';
import { useChatDraft, type ChatDraftScope } from './use-chat-draft';

export type DraftBoard = { id: string; title: string };
export function boardDraftScope({ userId, sessionId }: ChatDraftScope) {
  return { userId, sessionId: 'board:' + JSON.stringify(sessionId ?? null) };
}
export function parseBoardChoice(raw: string): DraftBoard | null | undefined {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw);
    if (
      typeof value?.id === 'string' &&
      value.id.trim() &&
      typeof value.title === 'string'
    )
      return value;
  } catch {
    // A damaged selection must never fall through to the newest board.
  }
  return null;
}

export function useBoardDraft(scope: ChatDraftScope) {
  const { input, setInput } = useChatDraft(boardDraftScope(scope));
  const board = useMemo(() => parseBoardChoice(input), [input]);
  const setBoard = useCallback(
    (choice?: DraftBoard) => setInput(choice ? JSON.stringify(choice) : ''),
    [setInput],
  );
  return { board, setBoard };
}
