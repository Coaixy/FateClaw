import { beforeEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../../../features/auth/api';

import { requestJson } from '@/lib/http/client';

vi.mock('@/lib/http/client', () => ({
  requestJson: vi.fn(),
}));

const requestJsonMock = vi.mocked(requestJson);

describe('authApi', () => {
  beforeEach(() => {
    requestJsonMock.mockReset();
    requestJsonMock.mockResolvedValue({});
  });

  it('registers a phone with an SMS challenge', async () => {
    await authApi.register('13800138000', 'password123', '123456');

    expect(requestJsonMock).toHaveBeenCalledWith('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        phoneNumber: '13800138000',
        password: 'password123',
        smsCaptchaCode: '123456',
      }),
    });
  });

  it('sends a registration SMS request with an image challenge', async () => {
    await authApi.sendSMSCaptcha(1, '13800138000', 'image-token', 'abcd');

    expect(requestJsonMock).toHaveBeenCalledWith('/api/auth/send-sms-captcha', {
      method: 'POST',
      body: JSON.stringify({
        type: 1,
        phoneNumber: '13800138000',
        captcha_token: 'image-token',
        captcha_answer: 'abcd',
      }),
    });
  });

  it('uses the password recovery SMS purpose', async () => {
    await authApi.sendSMSCaptcha(0, '13800138000', 'image-token', 'abcd');

    expect(requestJsonMock).toHaveBeenCalledWith('/api/auth/send-sms-captcha', {
      method: 'POST',
      body: JSON.stringify({
        type: 0,
        phoneNumber: '13800138000',
        captcha_token: 'image-token',
        captcha_answer: 'abcd',
      }),
    });
  });
});
