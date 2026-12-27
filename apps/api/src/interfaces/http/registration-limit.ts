import type { FastifyReply } from 'fastify';
import { fixedWindowRateLimit } from './rate-limit.js';
export async function allowRegistrationAttempt(
  ip: string,
  reply: FastifyReply,
): Promise<boolean> {
  const result = await fixedWindowRateLimit(`registration:${ip}`, 20, 600);
  if (result.allowed) return true;
  reply
    .header('Retry-After', result.retryAfterSec)
    .code(result.unavailable ? 503 : 429)
    .send({
      error: result.unavailable
        ? '注册服务暂时不可用，请稍后重试'
        : '注册请求过于频繁，请稍后再试',
    });
  return false;
}
