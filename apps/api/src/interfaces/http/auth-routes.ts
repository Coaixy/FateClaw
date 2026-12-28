import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CAPTCHA_CLIENT_HEADER,
  type AuthResponseDto,
  type CaptchaChallengeDto,
  type UserDto,
} from '@fateclaw/contracts/auth';

import { logger } from '#infrastructure/logger';
import {
  registerUser,
  loginUser,
  getUserSafe,
  changePassword,
  resetPasswordBySMS,
  getCurrentUserVerifiedPhone,
  resetCurrentUserPasswordBySMS,
} from '#modules/user/auth-service';
import {
  getSMSCaptchaPublicMessage,
  sendSMSCaptcha,
  SMSCaptchaError,
} from '#modules/user/sms-captcha-service';
import {
  isValidMainlandChinaPhone,
  normalizePhoneNumber,
} from '#modules/user/phone';
import { toUserDto } from '#contracts-adapter/auth-contract';
import { generateCaptcha, verifyCaptcha } from './captcha.js';
import {
  rateLimitCheck,
  rateLimitClear,
  rateLimitRecordFail,
} from './rate-limit.js';
import { allowRegistrationAttempt } from './registration-limit.js';
import { RegistrationError } from '#modules/user/registration-errors';

type AuthTokenUser = {
  id: string;
  auth_token_version?: number;
};

const PhoneSchema = z
  .string()
  .trim()
  .min(1, '手机号不能为空')
  .transform((value) => normalizePhoneNumber(value))
  .refine(isValidMainlandChinaPhone, '手机号格式不正确');

const CaptchaClientSchema = z.uuidv4('请刷新页面后重新获取验证码');

function captchaClient(request: FastifyRequest): string {
  return CaptchaClientSchema.parse(request.headers[CAPTCHA_CLIENT_HEADER]);
}

async function checkCaptcha(
  request: FastifyRequest,
  reply: FastifyReply,
  body: { captcha_token: string; captcha_answer: string },
): Promise<boolean> {
  const result = await verifyCaptcha(
    body.captcha_token,
    body.captcha_answer,
    captchaClient(request),
  );
  if (result.ok) return true;
  logger.warn(
    { route: request.routeOptions.url, reason: result.reason },
    'Captcha verification failed',
  );
  const error =
    result.reason === 'wrong_answer'
      ? '验证码错误'
      : '验证码已失效，请重新输入';
  reply.code(400).send({ error });
  return false;
}

const RegisterSchema = z.strictObject({
  phoneNumber: PhoneSchema,
  password: z.string().min(8, '密码至少 8 位'),
  smsCaptchaCode: z.string().trim().min(1, '短信验证码不能为空'),
});

const LoginSchema = z.strictObject({
  phone: PhoneSchema,
  password: z.string(),
  captcha_token: z.string().min(1),
  captcha_answer: z.string().min(1),
});

const SendSMSCaptchaSchema = z.strictObject({
  type: z.union([z.literal(0), z.literal(1)]),
  phoneNumber: PhoneSchema,
  captcha_token: z.string().min(1),
  captcha_answer: z.string().min(1),
});

const ChangePasswordSchema = z.strictObject({
  current_password: z.string().min(1, '当前密码不能为空'),
  new_password: z.string().min(8, '新密码至少 8 位'),
});

const ResetPasswordSchema = z.strictObject({
  phoneNumber: PhoneSchema,
  newPassword: z.string().min(8, '新密码至少 8 位'),
  smsCaptchaCode: z.string().trim().min(1, '短信验证码不能为空'),
});

const SendCurrentUserSMSCaptchaSchema = z.strictObject({
  captcha_token: z.string().min(1),
  captcha_answer: z.string().min(1),
});

const ResetCurrentUserPasswordSchema = z.strictObject({
  newPassword: z.string().min(8, '新密码至少 8 位'),
  smsCaptchaCode: z.string().trim().min(1, '短信验证码不能为空'),
});

function signAuthToken(app: FastifyInstance, user: AuthTokenUser): string {
  const payload = {
    userId: user.id,
    authTokenVersion: user.auth_token_version ?? 0,
  };
  return app.jwt.sign(payload, { expiresIn: '30d' });
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.get('/captcha', async (request): Promise<CaptchaChallengeDto> => {
    return generateCaptcha(captchaClient(request));
  });

  app.post('/send-sms-captcha', async (request, reply) => {
    const body = SendSMSCaptchaSchema.parse(request.body);
    if (body.type === 1 && !(await allowRegistrationAttempt(request.ip, reply)))
      return;

    if (!(await checkCaptcha(request, reply, body))) return;

    try {
      await sendSMSCaptcha({
        type: body.type,
        phoneNumber: body.phoneNumber,
        clientIp: request.ip,
      });
      return { success: true };
    } catch (err) {
      request.log.error({ err }, 'send sms captcha failed');
      return reply.code(400).send({
        error: getSMSCaptchaPublicMessage(err),
      });
    }
  });

  app.post('/me/send-sms-captcha', async (request, reply) => {
    await request.requireAuth();
    const body = SendCurrentUserSMSCaptchaSchema.parse(request.body);

    if (!(await checkCaptcha(request, reply, body))) return;

    try {
      const phone = await getCurrentUserVerifiedPhone(request.user.userId);
      await sendSMSCaptcha({
        type: 0,
        phoneNumber: phone,
        clientIp: request.ip,
      });
      return { success: true };
    } catch (err) {
      request.log.error({ err }, 'send current user sms captcha failed');
      return reply.code(400).send({
        error: getSMSCaptchaPublicMessage(err),
      });
    }
  });

  app.post('/register', async (request, reply) => {
    const body = RegisterSchema.parse(request.body);
    if (!(await allowRegistrationAttempt(request.ip, reply))) return;

    try {
      const user = await registerUser(
        body.phoneNumber,
        body.password,
        body.smsCaptchaCode,
        request.ip,
      );
      const token = signAuthToken(app, user);
      const safe: UserDto = toUserDto(user);
      const response: AuthResponseDto = { token, user: safe };
      return reply.code(201).send(response);
    } catch (err) {
      if (err instanceof RegistrationError)
        return reply.code(err.statusCode).send({ error: err.message });
      if (err instanceof SMSCaptchaError)
        return reply
          .code(err.exposeToUser ? 400 : 503)
          .send({ error: err.publicMessage });
      throw err;
    }
  });

  app.post('/login', async (request, reply) => {
    const body = LoginSchema.parse(request.body);

    const loginRateKey = `login:${normalizePhoneNumber(body.phone)}`;
    const limit = await rateLimitCheck(loginRateKey);
    if (!limit.allowed) {
      return reply
        .code(429)
        .header('Retry-After', Math.ceil((limit.retryAfterMs ?? 1000) / 1000))
        .send({ error: '登录尝试过于频繁，请稍后再试' });
    }

    if (!(await checkCaptcha(request, reply, body))) return;

    try {
      const user = await loginUser(body.phone, body.password);
      const token = signAuthToken(app, user);
      await rateLimitClear(loginRateKey);
      const safe: UserDto = toUserDto(user);
      const response: AuthResponseDto = { token, user: safe };
      return response;
    } catch (err) {
      await rateLimitRecordFail(loginRateKey);
      const message = err instanceof Error ? err.message : '登录失败';
      return reply.code(401).send({ error: message });
    }
  });

  app.get('/me', async (request, reply) => {
    await request.requireAuth();
    const safe = await getUserSafe(request.user.userId);
    if (!safe) {
      return reply.code(404).send({ error: '用户不存在' });
    }
    return safe;
  });

  app.post('/change-password', async (request, reply) => {
    await request.requireAuth();
    const body = ChangePasswordSchema.parse(request.body);

    try {
      await changePassword({
        userId: request.user.userId,
        currentPassword: body.current_password,
        nextPassword: body.new_password,
      });
      return { success: true };
    } catch (err) {
      const message = err instanceof Error ? err.message : '修改密码失败';
      return reply.code(400).send({ error: message });
    }
  });

  app.post('/reset-password', async (request, reply) => {
    const body = ResetPasswordSchema.parse(request.body);

    try {
      const user = await resetPasswordBySMS({
        phone: body.phoneNumber,
        nextPassword: body.newPassword,
        smsCaptchaCode: body.smsCaptchaCode,
        clientIp: request.ip,
      });
      const token = signAuthToken(app, user);
      const safe: UserDto = toUserDto(user);
      const response: AuthResponseDto = { token, user: safe };
      return response;
    } catch (err) {
      const message = err instanceof Error ? err.message : '重置密码失败';
      return reply.code(400).send({ error: message });
    }
  });

  app.post('/me/reset-password', async (request, reply) => {
    await request.requireAuth();
    const body = ResetCurrentUserPasswordSchema.parse(request.body);

    try {
      const user = await resetCurrentUserPasswordBySMS({
        userId: request.user.userId,
        nextPassword: body.newPassword,
        smsCaptchaCode: body.smsCaptchaCode,
        clientIp: request.ip,
      });
      const token = signAuthToken(app, user);
      const safe: UserDto = toUserDto(user);
      const response: AuthResponseDto = { token, user: safe };
      return response;
    } catch (err) {
      const message = err instanceof Error ? err.message : '重置密码失败';
      return reply.code(400).send({ error: message });
    }
  });
}
