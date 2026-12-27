import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  commitDirectPaipanForOwnedUser,
  listDirectPaipanCatalogForOwnedUser,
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
  app.get('/catalog', async (_request, reply) => {
    const result = await listDirectPaipanCatalogForOwnedUser();
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.post<{
    Body: {
      revisionOf?: { sessionId: string; messageId: string };
      skill?: string;
      input?: Record<string, unknown>;
      client_id?: string;
    };
  }>(
    '/preview',
    { preHandler: paipanPublicRateLimit },
    async (request, reply) => {
      const skill = request.body?.skill?.trim();
      const input = request.body?.input;
      const clientId = request.body?.client_id?.trim() || undefined;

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
        clientId,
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

  app.post<{
    Body: {
      target?: 'new_session_from_preview' | 'current_session';
      previewId?: string;
      sessionId?: string;
      skill?: string;
      input?: Record<string, unknown>;
      client_id?: string;
    };
  }>('/commit', async (request, reply) => {
    await request.requireAuth();

    const target = request.body?.target;
    if (target !== 'new_session_from_preview' && target !== 'current_session') {
      return reply.code(400).send({ error: '非法 target' });
    }

    const result = await commitDirectPaipanForOwnedUser(
      request.user.userId,
      {
        target,
        previewId: request.body?.previewId,
        sessionId: request.body?.sessionId,
        skill: request.body?.skill,
        input: request.body?.input,
      },
      request.body?.client_id?.trim() || undefined,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });
}
