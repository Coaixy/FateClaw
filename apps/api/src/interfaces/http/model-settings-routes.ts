import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { getUserModelSettingsOverview } from '#modules/system/system-config';
import { getDbPool } from '#infrastructure/db-pool';
import { getChatSession } from '#infrastructure/repositories/chat-repository';
export async function modelSettingsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('onRequest', async (request) => {
    await request.requireAuth();
  });

  app.get('/', async (request) =>
    getUserModelSettingsOverview(request.user.userId),
  );
  app.put('/confirm-metered', async (request, reply) => {
    const { session_id: sessionId } = z
      .strictObject({ session_id: z.string().min(1).max(200) })
      .parse(request.body);
    const session = await getChatSession(sessionId);
    if (
      !session ||
      session.user_id !== request.user.userId ||
      session.deleted_at
    )
      return reply.code(404).send({ error: '会话不存在或无权访问' });
    const result = await getDbPool().query(
      `UPDATE chat_sessions SET model_pool_key='official'
       WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL AND NOT EXISTS(
         SELECT 1 FROM agent_requests WHERE session_id=$1 AND state IN ('queued','dispatched','running','result_ready'))`,
      [sessionId, request.user.userId],
    );
    if (!result.rowCount)
      return reply.code(409).send({ error: '请等待当前回复结束后再确认' });
    return getUserModelSettingsOverview(request.user.userId);
  });
}
