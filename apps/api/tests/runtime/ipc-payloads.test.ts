import { describe, expect, it, vi } from 'vitest';

vi.mock('#infrastructure/db', () => ({
  getSingleAccountIdIfOnlyOne: vi.fn(),
}));
vi.mock('#infrastructure/redis', () => ({
  getRedis: vi.fn(),
}));

import {
  buildAiChatErrorResponsePayload,
  validateResponsePayload,
} from '#runtime/ipc-payloads';

describe('buildAiChatErrorResponsePayload', () => {
  it('产出的 error payload 必含 text 且能通过 validateResponsePayload', () => {
    const payload = buildAiChatErrorResponsePayload({
      accountId: 'web:acct-1',
      requestId: 'aichat-1-abc',
      sessionId: 'session-1',
      publicErrorText: '抱歉，AI 服务暂时不可用',
      error: '内部诊断细节：exit code 137 OOM',
      reasonCode: 'submit_error',
    });

    expect(validateResponsePayload(payload)).toBe(true);
    expect(payload.text).toBe('抱歉，AI 服务暂时不可用');
    expect(payload.status).toBe('error');
    expect(payload.publicReasonCode).toBe('submit_error');
    expect(payload.error).toContain('137');
    expect(payload.text).not.toContain('137');
  });

  it('省略可选字段时仍产出合法 payload（text 兜底不缺失）', () => {
    const payload = buildAiChatErrorResponsePayload({
      accountId: 'web:acct-2',
      requestId: 'aichat-2-def',
      publicErrorText: '处理超时，请重新发送',
      error: 'inbox stall timeout',
      reasonCode: 'inbox_stall_timeout',
    });

    expect(validateResponsePayload(payload)).toBe(true);
    expect(payload.text).toBe('处理超时，请重新发送');
    expect(payload.sessionId).toBeUndefined();
    expect(payload.usage).toBeUndefined();
  });
});
