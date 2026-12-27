import { expect, it } from 'vitest';
import { createChatDraftStore } from '@/features/chat/hooks/use-chat-draft';
import {
  boardDraftScope,
  parseBoardChoice,
} from '@/features/chat/hooks/use-board-draft';
it('restores the exact board beside its draft, never in a different scope', () => {
  const map = new Map<string, string>();
  const make = () =>
    createChatDraftStore(() => ({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    }));
  const s = { userId: 'u', sessionId: 's' };
  const store = make();
  store.setDraft(s, '解读此盘');
  store.setDraft(
    boardDraftScope(s),
    JSON.stringify({ id: 'first', title: '比' }),
  );
  const again = make();
  expect(again.getDraft(s)).toBe('解读此盘');
  expect(parseBoardChoice(again.getDraft(boardDraftScope(s)))?.id).toBe(
    'first',
  );
  for (const other of [
    { ...s, userId: 'other' },
    { ...s, sessionId: 'else' },
  ])
    expect(again.getDraft(boardDraftScope(other))).toBe('');
  expect(parseBoardChoice('{')).toBeNull();
  expect(parseBoardChoice('')).toBeUndefined();
});

it('restores both bindings together and never silently falls back to one', () => {
  const choice = { id: 'old', compareId: 'new', title: '甲乙' };
  expect(parseBoardChoice(JSON.stringify(choice))).toEqual(choice);
  expect(
    parseBoardChoice(JSON.stringify({ ...choice, compareId: 'old' })),
  ).toBeNull();
  expect(
    parseBoardChoice(JSON.stringify({ ...choice, newPair: [] })),
  ).toBeNull();
  const pair = { newPair: ['iching-paipan', 'bazi-paipan'], title: '双盘' };
  expect(parseBoardChoice(JSON.stringify(pair))).toBeUndefined();
});
