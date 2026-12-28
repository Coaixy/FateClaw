import Fastify, { type FastifyInstance } from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';

const services = vi.hoisted(() => ({
  registerUser: vi.fn(),
  loginUser: vi.fn(),
  getUserSafe: vi.fn(),
  changePassword: vi.fn(),
  resetPasswordBySMS: vi.fn(),
  getCurrentUserVerifiedPhone: vi.fn(),
  resetCurrentUserPasswordBySMS: vi.fn(),
}));
const { sendSMSCaptcha, fixedWindowRateLimit } = vi.hoisted(() => ({
  sendSMSCaptcha: vi.fn(),
  fixedWindowRateLimit: vi.fn(async () => ({
    allowed: true,
    retryAfterSec: 0,
  })),
}));

vi.mock('#modules/user/auth-service', () => services);
vi.mock('#modules/user/sms-captcha-service', () => ({
  SMSCaptchaError: class extends Error {},
  getSMSCaptchaPublicMessage: vi.fn(),
  sendSMSCaptcha,
}));
vi.mock('#interfaces/http/captcha', () => ({
  generateCaptcha: vi.fn(),
  verifyCaptcha: vi.fn(async () => ({ ok: true })),
}));
vi.mock('#interfaces/http/rate-limit', () => ({
  fixedWindowRateLimit,
  rateLimitCheck: vi.fn(async () => ({ allowed: true })),
  rateLimitClear: vi.fn(),
  rateLimitRecordFail: vi.fn(),
}));

import { authRoutes } from '#interfaces/http/auth-routes';
import { generateCaptcha, verifyCaptcha } from '#interfaces/http/captcha';

const clientId = '97d2529b-a32d-49be-aca6-5fbf5ef89006';
const captchaHeaders = { 'x-captcha-client': clientId };

describe('authentication HTTP routes', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify({ trustProxy: 'loopback' });
    app.setErrorHandler((error, _request, reply) => {
      return reply
        .code(error instanceof ZodError ? 400 : 500)
        .send({ error: error.message });
    });
    await app.register(fastifyJwt, {
      secret: 'synthetic-test-signing-secret-for-auth-routes',
    });
    await app.register(authRoutes, { prefix: '/api/auth' });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('binds the challenge to the page across proxy changes while preserving request IP limits', async () => {
    vi.mocked(generateCaptcha).mockResolvedValueOnce({
      token: 'synthetic',
      svg: '<svg/>',
    });
    const image = await app.inject({
      url: '/api/auth/captcha',
      headers: {
        ...captchaHeaders,
        'x-forwarded-for': '192.0.2.1, 203.0.113.10',
      },
    });
    expect(image.statusCode).toBe(200);
    expect(generateCaptcha).toHaveBeenCalledWith(clientId);
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/send-sms-captcha',
      headers: {
        ...captchaHeaders,
        'x-forwarded-for': '192.0.2.1, 203.0.113.20',
      },
      payload: {
        type: 1,
        phoneNumber: '13800138000',
        captcha_token: image.json().token,
        captcha_answer: 'abcde',
      },
    });
    expect(response.statusCode).toBe(200);
    expect(verifyCaptcha).toHaveBeenCalledWith('synthetic', 'abcde', clientId);
    expect(fixedWindowRateLimit).toHaveBeenCalledWith(
      'registration:203.0.113.20',
      20,
      600,
    );
    expect(sendSMSCaptcha).toHaveBeenCalledWith(
      expect.objectContaining({ clientIp: '203.0.113.20' }),
    );
  });

  it.each([{}, { 'x-captcha-client': 'invalid' }])(
    'requires a valid page identifier for both requests',
    async (headers) => {
      const image = await app.inject({ url: '/api/auth/captcha', headers });
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers,
        payload: {
          phone: '13800138000',
          password: 'test-password',
          captcha_token: 'synthetic',
          captcha_answer: 'abcde',
        },
      });
      expect(image.statusCode).toBe(400);
      expect(login.statusCode).toBe(400);
      expect(generateCaptcha).not.toHaveBeenCalled();
      expect(verifyCaptcha).not.toHaveBeenCalled();
      expect(services.loginUser).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['wrong_answer', '验证码错误'],
    ['client_mismatch', '验证码已失效，请重新输入'],
    ['expired_or_consumed', '验证码已失效，请重新输入'],
  ])('stops before password verification on %s', async (reason, error) => {
    vi.mocked(verifyCaptcha).mockResolvedValueOnce({ ok: false, reason });
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: captchaHeaders,
      payload: {
        phone: '13800138000',
        password: 'test-password',
        captcha_token: 'synthetic',
        captcha_answer: 'abcde',
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(services.loginUser).not.toHaveBeenCalled();
  });

  it.each([
    { method: 'GET', url: '/api/auth/google/start?next=/clients' },
    { method: 'GET', url: '/api/auth/google/callback?code=code&state=state' },
    { method: 'POST', url: '/api/auth/oauth/exchange' },
  ] as const)('disables $method $url', async ({ method, url }) => {
    const response = await app.inject({
      method,
      url,
      ...(method === 'POST' ? { payload: { code: 'synthetic-code' } } : {}),
    });

    expect(response.statusCode).toBe(404);
    expect(response.headers.location).toBeUndefined();
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(response.json()).not.toHaveProperty('token');
  });

  it.each(['register', 'send-sms-captcha'])(
    'accepts phone %s requests',
    async (path) => {
      services.registerUser.mockResolvedValue({
        id: 'synthetic-new-user',
        phone: '13800138000',
        phone_verified: true,
        password_hash: 'synthetic-hash',
        role: 'consumer',
        purchased_coins: 0,
        bonus_coins: 0,
        reserved_coins: 0,
        created_at: '2026-10-17T00:00:00Z',
      });
      const response = await app.inject({
        method: 'POST',
        url: `/api/auth/${path}`,
        headers: path === 'register' ? {} : captchaHeaders,
        payload:
          path === 'register'
            ? {
                phoneNumber: '13800138000',
                password: 'password123',
                smsCaptchaCode: '123456',
              }
            : {
                type: 1,
                phoneNumber: '13800138000',
                captcha_token: 'synthetic',
                captcha_answer: 'abcde',
              },
      });
      expect(response.statusCode).toBe(path === 'register' ? 201 : 200);
      if (path === 'register') {
        expect(services.registerUser).toHaveBeenCalledWith(
          '13800138000',
          'password123',
          '123456',
          '127.0.0.1',
        );
      } else {
        expect(sendSMSCaptcha).toHaveBeenCalledWith({
          type: 1,
          phoneNumber: '13800138000',
          clientIp: '127.0.0.1',
        });
      }
    },
  );

  it('rejects removed fields before issuing an SMS challenge', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/auth/send-sms-captcha',
      headers: captchaHeaders,
      payload: {
        type: 1,
        phoneNumber: '+86 13800138000',
        captcha_token: 'synthetic-captcha',
        captcha_answer: 'abcde',
        inviteCode: ' 0123456789ABCDEF01234567 ',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(sendSMSCaptcha).not.toHaveBeenCalled();
  });

  it('keeps SMS password recovery available', async () => {
    const user = {
      id: 'existing-phone-user',
      phone: '13800138000',
      phone_verified: true,
      password_hash: 'synthetic-hash',
      role: 'consumer',
      purchased_coins: 0,
      bonus_coins: 0,
      reserved_coins: 0,
      created_at: '2026-10-17T00:00:00Z',
    };
    services.resetPasswordBySMS.mockResolvedValueOnce(user);
    const smsResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/send-sms-captcha',
      headers: captchaHeaders,
      payload: {
        type: 0,
        phoneNumber: '13800138000',
        captcha_token: 'synthetic-captcha',
        captcha_answer: 'abcde',
      },
    });
    const resetResponse = await app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      payload: {
        phoneNumber: '13800138000',
        newPassword: 'new-password',
        smsCaptchaCode: '123456',
      },
    });

    expect(smsResponse.statusCode).toBe(200);
    expect(resetResponse.statusCode).toBe(200);
    expect(sendSMSCaptcha).toHaveBeenCalledWith({
      type: 0,
      phoneNumber: user.phone,
      clientIp: '127.0.0.1',
    });
    expect(services.resetPasswordBySMS).toHaveBeenCalledWith({
      phone: user.phone,
      nextPassword: 'new-password',
      smsCaptchaCode: '123456',
      clientIp: '127.0.0.1',
    });
    expect(fixedWindowRateLimit).not.toHaveBeenCalled();
    expect(app.jwt.verify(resetResponse.json().token)).toMatchObject({
      userId: user.id,
    });
  });

  it.each([
    {
      path: 'register',
      status: 201,
      payload: {
        phoneNumber: '+86 13800138000',
        password: 'test-password',
        smsCaptchaCode: '123456',
      },
    },
    {
      path: 'login',
      status: 200,
      payload: {
        phone: '+86 13800138000',
        password: 'test-password',
        captcha_token: 'synthetic-captcha',
        captcha_answer: 'abcde',
      },
    },
  ])('keeps phone $path available', async ({ path, status, payload }) => {
    const user = {
      id: 'phone-user',
      phone: '13800138000',
      phone_verified: true,
      password_hash: 'synthetic-hash',
      role: 'consumer',
      purchased_coins: 0,
      bonus_coins: 0,
      reserved_coins: 0,
      created_at: '2026-10-17T00:00:00.000Z',
    };
    services.registerUser.mockResolvedValue(user);
    services.loginUser.mockResolvedValue(user);

    const response = await app.inject({
      method: 'POST',
      url: `/api/auth/${path}`,
      headers: path === 'register' ? {} : captchaHeaders,
      payload,
    });

    expect(response.statusCode).toBe(status);
    expect(app.jwt.verify(response.json().token)).toMatchObject({
      userId: user.id,
      authTokenVersion: 0,
    });
    expect(response.json().user).toMatchObject({
      id: user.id,
      phone: '138****8000',
      phone_verified: true,
    });
    expect(response.json().user).not.toHaveProperty('password_hash');
    if (path === 'register') {
      expect(services.registerUser).toHaveBeenCalledWith(
        user.phone,
        payload.password,
        '123456',
        '127.0.0.1',
      );
    } else {
      expect(verifyCaptcha).toHaveBeenCalledWith(
        'synthetic-captcha',
        'abcde',
        clientId,
      );
      expect(services.loginUser).toHaveBeenCalledWith(
        user.phone,
        payload.password,
      );
    }
  });
});
