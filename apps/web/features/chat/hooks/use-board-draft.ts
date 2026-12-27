'use client';
import { useCallback, useMemo } from 'react';
import { useChatDraft, type ChatDraftScope } from './use-chat-draft';

export type DraftBoard = { title: string } & (
  | { id: string; compareId?: string; newPair?: never }
  | { newPair: [string, string]; id?: never; compareId?: never }
);
export function boardDraftScope({ userId, sessionId }: ChatDraftScope) {
  return { userId, sessionId: 'board:' + JSON.stringify(sessionId ?? null) };
}
export function parseBoardChoice(raw: string): DraftBoard | null | undefined {
  if (!raw) return undefined;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.title !== 'string') return null;
    if (value.newPair !== undefined)
      return value.id === undefined &&
        value.compareId === undefined &&
        Array.isArray(value.newPair) &&
        value.newPair.length === 2 &&
        value.newPair.every(
          (s: unknown) => typeof s === 'string' && s.endsWith('-paipan'),
        )
        ? value
        : null;
    if (
      value.compareId !== undefined &&
      (typeof value.compareId !== 'string' ||
        !value.compareId.trim() ||
        value.id === value.compareId)
    )
      return null;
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
