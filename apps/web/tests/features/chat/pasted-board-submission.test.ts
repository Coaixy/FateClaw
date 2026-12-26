import { afterEach, describe, expect, it, vi } from 'vitest';

import { startUserPastedBoardSubmission } from '../../../features/chat/pasted-board-submission';
import type { UserPastedBoardInput } from '../../../features/chat/pasted-board-input';

const pastedBoard: UserPastedBoardInput = {
  category: '八字',
  content: '乾造：甲子 乙丑 丙寅 丁卯',
  question: '看看事业',
};

afterEach(() => vi.unstubAllGlobals());

describe('startUserPastedBoardSubmission', () => {
  it('keeps an offline chart editable without creating a session or posting a turn', async () => {
    const sendMessage = vi.fn();
    vi.stubGlobal('navigator', { onLine: false });
    const sent = await startUserPastedBoardSubmission({
      pastedBoard,
      sendMessage,
    });
    expect(sent).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'waits for the chat submission outcome (%s) without resending',
    async (accepted) => {
      let resolve!: (value: boolean) => void;
      const sendMessage = vi.fn(
        () =>
          new Promise<boolean>((done) => {
            resolve = done;
          }),
      );
      const result = startUserPastedBoardSubmission({
        pastedBoard,
        sendMessage,
      });
      expect(sendMessage).toHaveBeenCalledExactlyOnceWith('看看事业', {
        inputKind: 'user_pasted_board',
        pastedBoard,
      });
      resolve(accepted);
      await expect(result).resolves.toBe(accepted);
      expect(sendMessage).toHaveBeenCalledOnce();
    },
  );
});
