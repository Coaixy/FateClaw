import { it, expect } from 'vitest';
import type { OriginalBoardDto } from '@fateclaw/contracts/chat';
import { paipanSheetConfigReducer } from '@/features/chat/hooks/use-chart-sheet';
import { pastedBoardReducer } from '@/features/chat/hooks/use-pasted-board';
import type { GuestPreview } from '@/features/chat/login-handoff';

it('never carries an old revision into a guest sheet or the guest preview into a correction', () => {
  const empty = { mode: null, skill: null, lockSkill: false };
  const revision = { messageId: 'old' } as unknown as OriginalBoardDto;
  const recovered = { draft: { date: 'example' } } as unknown as GuestPreview;
  const correcting = paipanSheetConfigReducer(empty, {
    type: 'openCurrentSession',
    revision,
    skill: 'iching-paipan',
  });
  const guest = paipanSheetConfigReducer(correcting, {
    type: 'openPreChat',
    recovered,
  });
  expect(guest.revision).toBeUndefined();
  expect(guest.lockSkill).toBe(false);
  const next = paipanSheetConfigReducer(guest, { type: 'openCurrentSession' });
  expect(next.recovered).toBeUndefined();
  expect(paipanSheetConfigReducer(next, { type: 'close' })).toEqual(empty);
});
it('ignores a late sheet close after a different chart was pasted', () => {
  const first = pastedBoardReducer(
    { draft: '', sheetOpen: false, draftSource: 'manual' },
    { type: 'open', draft: 'old', source: 'paste' },
  );
  const second = pastedBoardReducer(first, {
    type: 'open',
    draft: 'new',
    source: 'paste',
  });
  expect(pastedBoardReducer(second, { type: 'close', sheet: first })).toBe(
    second,
  );
  expect(
    pastedBoardReducer(second, { type: 'close', sheet: second }).draft,
  ).toBe('');
});
