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

  it('uses the same page identifier for image refresh, login and both SMS routes', async () => {
    await authApi.captcha();
    await authApi.captcha();
    await authApi.login('13800138000', 'password123', 'image-token', 'abcde');
    await authApi.sendSMSCaptcha(1, '13800138000', 'image-token', 'abcde');
    await authApi.sendCurrentUserSMSCaptcha('image-token', 'abcde');
    const ids = requestJsonMock.mock.calls.map(([, options]) =>
      new Headers(options?.headers).get('x-captcha-client'),
    );
    expect(ids[0]).toMatch(
      /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    );
    expect(ids).toEqual(Array(5).fill(ids[0]));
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
      headers: { 'x-captcha-client': expect.any(String) },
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
      headers: { 'x-captcha-client': expect.any(String) },
      body: JSON.stringify({
        type: 0,
        phoneNumber: '13800138000',
        captcha_token: 'image-token',
        captcha_answer: 'abcd',
      }),
    });
  });
});
