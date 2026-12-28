import { listDirectPaipanCatalog } from '#modules/chat/paipan-runtime';
import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  commitDirectPaipanForOwnedUser,
  previewDirectPaipanForOwnedUser,
} from '#modules/chat/paipan-service';
import { reverseGanzhiForPaipan } from '#modules/chat/ganzhi-reverse-service';
import { getUserById } from '#infrastructure/db';
import { fixedWindowRateLimit } from './rate-limit.js';

const PAIPAN_PUBLIC_RATE_LIMIT_PER_MIN = 60;

async function paipanPublicRateLimit(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const { allowed, retryAfterSec, unavailable } = await fixedWindowRateLimit(
    `paipan:${request.ip}`,
    PAIPAN_PUBLIC_RATE_LIMIT_PER_MIN,
    60,
  );
  if (!allowed) {
    reply.header('Retry-After', String(retryAfterSec));
    await reply.code(unavailable ? 503 : 429).send({
      error: unavailable
        ? '限流服务暂时不可用，请稍后重试'
        : '请求过于频繁，请稍后再试',
    });
  }
}

function isJwtVerificationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === 'string' &&
    (code.startsWith('FST_JWT') || code.startsWith('FAST_JWT'))
  );
}

async function resolveOptionalUserId(
  request: FastifyRequest,
): Promise<string | undefined> {
  if (!request.headers.authorization) {
    return undefined;
  }

  try {
    await request.jwtVerify();
    if (typeof request.user.authTokenVersion !== 'number') {
      return undefined;
    }
    const user = await getUserById(request.user.userId);
    if (
      !user ||
      (user.auth_token_version ?? 0) !== request.user.authTokenVersion
    ) {
      return undefined;
    }
    return request.user.userId;
  } catch (error) {
    if (isJwtVerificationError(error)) {
      return undefined;
    }
    throw error;
  }
}

export async function paipanRoutes(app: FastifyInstance): Promise<void> {
  app.get('/catalog', async () => listDirectPaipanCatalog());

  app.post<{
    Body: {
      revisionOf?: { versionId: string; sessionId?: string };
      skill?: string;
      input?: Record<string, unknown>;
    };
  }>(
    '/preview',
    { preHandler: paipanPublicRateLimit },
    async (request, reply) => {
      if (
        !request.body ||
        typeof request.body !== 'object' ||
        Array.isArray(request.body) ||
        Object.keys(request.body).some(
          (key) => !['skill', 'input', 'revisionOf'].includes(key),
        )
      )
        return reply.code(400).send({ error: '请检查排盘请求字段。' });
      const skill =
        typeof request.body.skill === 'string'
          ? request.body.skill.trim()
          : undefined;
      const input = request.body?.input;

      if (!skill) {
        return reply.code(400).send({ error: '缺少 skill' });
      }
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return reply.code(400).send({ error: '缺少有效的 input' });
      }

      const userId = await resolveOptionalUserId(request);
      const result = await previewDirectPaipanForOwnedUser({
        revisionOf: request.body?.revisionOf,
        userId,
        skill,
        input,
      });
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.post<{
    Body: unknown;
  }>(
    '/ganzhi-reverse',
    { preHandler: paipanPublicRateLimit },
    async (request, reply) => {
      const result = reverseGanzhiForPaipan(request.body);
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.post<{ Body: import('@fateclaw/contracts/chat').PaipanCommitRequestDto }>(
    '/commit',
    async (request, reply) => {
      await request.requireAuth();
      const result = await commitDirectPaipanForOwnedUser(
        request.user.userId,
        request.body,
      );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );
}
