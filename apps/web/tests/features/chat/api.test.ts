import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from 'vitest';

import type { UserPastedBoardInput } from '../../../features/chat/api';
import {
  buildChatSessionStreamUrl,
  chatSessionsApi,
} from '../../../features/chat/api';
import {
  getAiChatStreamReconnectDelay,
  getAiChatStreamErrorMessage,
  getAiChatSendErrorMessage,
  isRecoverableChatSendInterruption,
  sendChatSessionMessageWithOptions,
} from '../../../features/chat/hooks/use-chat-messages';

import { requestJson } from '@/lib/http/client';
import { clearAuthScopedCaches } from '@/lib/auth-scoped-cache';

vi.mock('@/lib/http/client', () => ({
  getApiBase: () => '',
  requestJson: vi.fn(),
}));

const requestJsonMock = vi.mocked(requestJson);

const pastedBoard: UserPastedBoardInput = {
  category: '八字',
  content: '乾造：甲子 乙丑 丙寅 丁卯',
  question: '看看事业',
};

describe('conversation list snapshots', () => {
  afterEach(() => {
    clearAuthScopedCaches();
    vi.unstubAllGlobals();
    requestJsonMock.mockReset();
  });

  it('reuses the active list between routes until a session write completes', async () => {
    vi.stubGlobal('window', {
      localStorage: { getItem: () => 'test-user-token' },
    });
    const initial = [{ id: 'session', title: 'Before' }];
    requestJsonMock
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce([{ id: 'session', title: 'After' }]);

    await expect(chatSessionsApi.list()).resolves.toBe(initial);
    expect(chatSessionsApi.readListSnapshot()).toBe(initial);
    await expect(chatSessionsApi.list()).resolves.toBe(initial);
    expect(requestJsonMock).toHaveBeenCalledTimes(1);

    await chatSessionsApi.update('session', 'After');
    expect(chatSessionsApi.readListSnapshot()).toBeUndefined();
    await expect(chatSessionsApi.list()).resolves.toEqual([
      { id: 'session', title: 'After' },
    ]);
    expect(requestJsonMock).toHaveBeenCalledTimes(3);
  });

  it('loads historical sessions without any profile directory requests', async () => {
    const sessions = [
      { id: 'history', client_id: 'legacy', title: '原有会话' },
    ];
    requestJsonMock.mockResolvedValueOnce(sessions);
    expect(await chatSessionsApi.list()).toEqual(sessions);
    expect(requestJsonMock).toHaveBeenCalledTimes(1);
    expect(requestJsonMock.mock.calls[0][0]).toContain('/api/chat-sessions');
  });
});

describe('chatSessionsApi.send', () => {
  beforeEach(() => {
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue(
      'd8e3b89d-a005-45fc-80cb-52eb82e36420',
    );
    requestJsonMock.mockReset();
    requestJsonMock.mockResolvedValue({
      text: 'ok',
      session_title: '事业',
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it('serializes user pasted-board send options', async () => {
    await chatSessionsApi.send('s 1', '看看事业', {
      inputKind: 'user_pasted_board',
      pastedBoard,
    });

    expect(requestJsonMock).toHaveBeenCalledWith(
      '/api/chat-sessions/s/s%201/messages',
      {
        method: 'POST',
        body: JSON.stringify({
          content: '看看事业',
          input_kind: 'user_pasted_board',
          pasted_board: pastedBoard,
          submission_id: 'd8e3b89d-a005-45fc-80cb-52eb82e36420',
        }),
        exposeServerErrorMessage: true,
        timeoutMs: 15_000,
        headers: {
          'x-no-compression': '1',
        },
      },
    );
  });

  it('serializes selected board send options without pasted board', async () => {
    await chatSessionsApi.send('s 1', '看这个盘', {
      selectedBoardMessageId: 'board-1',
    });

    expect(requestJsonMock).toHaveBeenCalledWith(
      '/api/chat-sessions/s/s%201/messages',
      {
        method: 'POST',
        body: JSON.stringify({
          content: '看这个盘',
          selected_board_message_id: 'board-1',
          submission_id: 'd8e3b89d-a005-45fc-80cb-52eb82e36420',
        }),
        exposeServerErrorMessage: true,
        timeoutMs: 15_000,
        headers: {
          'x-no-compression': '1',
        },
      },
    );
  });

  it('serializes normal send options without pasted board', async () => {
    await chatSessionsApi.send('s 1', '普通问题', { inputKind: 'normal' });

    expect(requestJsonMock).toHaveBeenCalledWith(
      '/api/chat-sessions/s/s%201/messages',
      {
        method: 'POST',
        body: JSON.stringify({
          content: '普通问题',
          input_kind: 'normal',
          submission_id: 'd8e3b89d-a005-45fc-80cb-52eb82e36420',
        }),
        exposeServerErrorMessage: true,
        timeoutMs: 15_000,
        headers: {
          'x-no-compression': '1',
        },
      },
    );
  });

  it('skips memory for ordinary and pasted messages in a temporary session', async () => {
    await chatSessionsApi.send('session-temp-1', '问财运');
    await chatSessionsApi.send('session-temp-1', '看看事业', {
      inputKind: 'user_pasted_board',
      pastedBoard,
    });
    expect(requestJsonMock).toHaveBeenCalledTimes(2);
    for (const [, request] of requestJsonMock.mock.calls) {
      expect(JSON.parse(String(request?.body))).toMatchObject({
        skip_memory: true,
      });
    }
  });

  it('passes abort signals to the send request', async () => {
    const controller = new AbortController();

    await chatSessionsApi.send('s 1', '普通问题', undefined, {
      signal: controller.signal,
    });

    expect(requestJsonMock).toHaveBeenCalledWith(
      '/api/chat-sessions/s/s%201/messages',
      {
        method: 'POST',
        body: JSON.stringify({
          content: '普通问题',
          submission_id: 'd8e3b89d-a005-45fc-80cb-52eb82e36420',
        }),
        exposeServerErrorMessage: true,
        timeoutMs: 15_000,
        headers: {
          'x-no-compression': '1',
        },
        signal: controller.signal,
      },
    );
  });
});

describe('chatSessionsApi.cancel', () => {
  beforeEach(() => {
    requestJsonMock.mockReset();
    requestJsonMock.mockResolvedValue({ success: true });
  });

  it('posts to the session cancel endpoint', async () => {
    await chatSessionsApi.cancel('s 1', 'aichat-first');

    expect(requestJsonMock).toHaveBeenCalledWith(
      '/api/chat-sessions/s/s%201/messages/cancel',
      {
        body: JSON.stringify({ request_id: 'aichat-first' }),
        method: 'POST',
        timeoutMs: 15_000,
      },
    );
  });
});

describe('sendChatSessionMessageWithOptions', () => {
  beforeEach(() => {
    requestJsonMock.mockReset();
  });

  it('passes user pasted-board options to sender', async () => {
    const sender = vi.fn<typeof chatSessionsApi.send>().mockResolvedValue({
      text: 'ok',
      session_title: '事业',
    });

    await sendChatSessionMessageWithOptions(sender, 's 1', '看看事业', {
      inputKind: 'user_pasted_board',
      pastedBoard,
    });

    expect(sender).toHaveBeenCalledWith('s 1', '看看事业', {
      inputKind: 'user_pasted_board',
      pastedBoard,
    });
  });

  it('passes selected board options to sender', async () => {
    const sender = vi.fn<typeof chatSessionsApi.send>().mockResolvedValue({
      text: 'ok',
      session_title: '选盘',
    });

    await sendChatSessionMessageWithOptions(sender, 's 1', '看这个盘', {
      selectedBoardMessageId: 'board-1',
    });

    expect(sender).toHaveBeenCalledWith('s 1', '看这个盘', {
      selectedBoardMessageId: 'board-1',
    });
  });

  it('passes request options to sender', async () => {
    const controller = new AbortController();
    const sender = vi.fn<typeof chatSessionsApi.send>().mockResolvedValue({
      text: 'ok',
      session_title: '选盘',
    });

    await sendChatSessionMessageWithOptions(
      sender,
      's 1',
      '看这个盘',
      undefined,
      { signal: controller.signal },
    );

    expect(sender).toHaveBeenCalledWith('s 1', '看这个盘', undefined, {
      signal: controller.signal,
    });
  });
});

describe('isRecoverableChatSendInterruption', () => {
  it('treats browser network disconnects as recoverable send interruptions', () => {
    expect(
      isRecoverableChatSendInterruption(
        Object.assign(new Error('网络连接失败'), { status: 0 }),
      ),
    ).toBe(true);
  });

  it('keeps server-side send failures non-recoverable', () => {
    expect(
      isRecoverableChatSendInterruption(
        Object.assign(new Error('AI 处理失败'), { status: 502 }),
      ),
    ).toBe(false);
    expect(isRecoverableChatSendInterruption(new Error('AI 处理失败'))).toBe(
      false,
    );
  });
});

describe('getAiChatStreamReconnectDelay', () => {
  it('uses capped exponential backoff for stream reconnects', () => {
    expect(getAiChatStreamReconnectDelay(0)).toBe(500);
    expect(getAiChatStreamReconnectDelay(3)).toBe(4000);
    expect(getAiChatStreamReconnectDelay(10)).toBe(8000);
  });
});

describe('getAiChatStreamErrorMessage', () => {
  it('prefers public stream error text', () => {
    expect(
      getAiChatStreamErrorMessage({
        publicErrorText: 'Official model request failed',
        error: 'provider failed',
      }),
    ).toBe('Official model request failed');
  });

  it('falls back to raw stream errors', () => {
    expect(
      getAiChatStreamErrorMessage({
        error: 'model not found',
      }),
    ).toBe('model not found');
  });

  it('uses a generic message when the stream error is empty', () => {
    expect(
      getAiChatStreamErrorMessage({
        publicErrorText: '   ',
        error: '   ',
      }),
    ).toBe('抱歉，AI 服务暂时不可用，请稍后重试');
  });
});

describe('getAiChatSendErrorMessage', () => {
  it.each([
    [400, '核对输入'],
    [401, '重新登录'],
    [413, '精简'],
    [429, '稍后'],
  ] as const)(
    'offers recovery for a confirmed %i rejection',
    (status, advice) => {
      expect(
        getAiChatSendErrorMessage(
          Object.assign(new Error('请求失败，请检查后重试'), { status }),
        ),
      ).toContain(advice);
    },
  );
  it('shows reconnecting copy for generic request disconnects', () => {
    expect(getAiChatSendErrorMessage(new Error('请求失败，请检查后重试'))).toBe(
      '请求断开，正在重连',
    );
    expect(
      getAiChatSendErrorMessage(
        new Error('网络连接失败，请检查服务是否正常后重试'),
      ),
    ).toBe('请求断开，正在重连');
  });

  it('keeps specific server error messages visible', () => {
    expect(
      getAiChatSendErrorMessage(new Error('Official model request failed')),
    ).toBe('Official model request failed');
  });
});

describe('buildChatSessionStreamUrl', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        location: {
          protocol: 'https:',
          host: 'app.example.test',
        },
      },
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  });

  it('builds same-origin websocket URLs with stream ticket query auth', () => {
    expect(buildChatSessionStreamUrl('s 1', 'ticket value')).toBe(
      'wss://app.example.test/api/chat-sessions/s/s%201/stream?ticket=ticket%20value',
    );
  });
});

it('requires the pasted board and its input kind together', () => {
  type Options = Parameters<typeof chatSessionsApi.send>[2];
  type Kind = { inputKind: 'user_pasted_board' };
  type Board = { pastedBoard: UserPastedBoardInput };

  expectTypeOf<Kind & Board>().toExtend<Options>();
  expectTypeOf<Kind>().not.toExtend<Options>();
  expectTypeOf<Board>().not.toExtend<Options>();
});

it('stops after bounded receipt lookups and reuses the saved board and ID on explicit retry', async () => {
  const { pendingSend, ReceiptPending } =
    await import('@/features/chat/utils/outbox');
  const fail = Object.assign(new Error('offline'), { status: 0 });
  const missing = Object.assign(new Error('missing'), { status: 404 });
  const options = { selectedBoardMessageId: 'first' };
  const send = () =>
    chatSessionsApi.send('isolated', '看原盘', options, { userId: 'u' });
  requestJsonMock
    .mockReset()
    .mockRejectedValueOnce(fail)
    .mockRejectedValue(missing);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const check = expect(send()).rejects.toBeInstanceOf(ReceiptPending);
    for (let i = 0; i < 20 && requestJsonMock.mock.calls.length < 2; i++)
      await new Promise<void>((resolve) => setImmediate(resolve));
    await vi.advanceTimersByTimeAsync(2000);
    await check;
    expect(requestJsonMock).toHaveBeenCalledTimes(4);
    const saved = pendingSend('u', 'isolated')!;
    expect(saved.options).toEqual(options);
    expect(pendingSend('another', 'isolated')).toBeUndefined();
    requestJsonMock
      .mockRejectedValueOnce(missing)
      .mockResolvedValueOnce({ accepted: true, request_id: 'done' });
    await send();
    expect(
      JSON.parse(String(requestJsonMock.mock.calls.at(-1)?.[1]?.body))
        .submission_id,
    ).toEqual(saved.id);
    expect(pendingSend('u', 'isolated')).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
