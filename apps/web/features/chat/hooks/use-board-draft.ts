'use client';
import { useCallback, useMemo } from 'react';
import { useChatDraft, type ChatDraftScope } from './use-chat-draft';

export type DraftBoard = { title: string; id: string; compareId?: string };
export function boardDraftScope({ userId, sessionId }: ChatDraftScope) {
  return { userId, sessionId: 'board:' + JSON.stringify(sessionId ?? null) };
}
export function parseBoardChoice(raw: string): DraftBoard | null | undefined {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw);
    if (
      typeof value?.title !== 'string' ||
      Object.keys(value).some((k) => !['id', 'compareId', 'title'].includes(k))
    )
      return null;
    if (
      value.compareId !== undefined &&
      (typeof value.compareId !== 'string' ||
        !value.compareId.trim() ||
        value.id === value.compareId)
    )
      return null;
    if (typeof value.id === 'string' && value.id.trim()) return value;
  } catch {}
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
