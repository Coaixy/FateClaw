import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  deleteConversationLogsForAdminUser,
  getChatSessionsForAdmin,
  getConversationLogSummaries,
  getMessagesForAdmin,
  getUserById,
  getAdminChatSessionDetail,
} from '#modules/admin/admin-service';

export async function adminConversationRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.delete('/users/:id/logs', async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = await getUserById(id);
    if (!user) {
      return reply.code(404).send({ error: '用户不存在' });
    }
    const deletedCount = await deleteConversationLogsForAdminUser(id);
    return { success: true, deleted_count: deletedCount };
  });

  app.get('/messages', async (request) => {
    const query = request.query as {
      account_id?: string;
      user_id?: string;
      session_id?: string;
      limit?: string;
      offset?: string;
    };
    return getMessagesForAdmin({
      accountId: query.account_id,
      userId: query.user_id,
      sessionId: query.session_id,
      limit: query.limit ? Number(query.limit) : undefined,
      offset: query.offset ? Number(query.offset) : undefined,
    });
  });

  app.get('/chat-sessions', async (request) => {
    const query = request.query as {
      account_id?: string;
      user_id?: string;
      limit?: string;
      offset?: string;
    };
    return getChatSessionsForAdmin({
      accountId: query.account_id,
      userId: query.user_id,
      limit: query.limit ? Number(query.limit) : undefined,
      offset: query.offset ? Number(query.offset) : undefined,
    });
  });

  app.get<{ Params: { sessionId: string } }>(
    '/chat-sessions/:sessionId',
    async (request, reply) => {
      const { sessionId } = request.params;
      const result = await getAdminChatSessionDetail(sessionId);
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.get('/logs', async (request, reply) => {
    const parsed = z
      .object({
        accountId: z.string().trim().min(1).max(256).optional(),
        q: z.string().trim().max(256).optional(),
        source: z.enum(['tools', 'text', 'waived']).optional(),
        result: z
          .enum(['success', 'interrupted', 'user_stop', 'failed'])
          .optional(),
        chart: z.string().max(60).optional(),
        charge: z.enum(['charged', 'pending', 'review']).optional(),
        minMs: z.coerce.number().int().min(0).max(3600000).optional(),
        since: z.string().datetime({ offset: true }).optional(),
        before: z.string().datetime({ offset: true }).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().nonnegative().max(10000000).default(0),
      })
      .safeParse(request.query);
    if (!parsed.success)
      return reply.code(400).send({ error: '日志筛选条件无效' });
    const { accountId, limit, before, ...filters } = parsed.data;
    return getConversationLogSummaries(accountId, limit, before, filters);
  });

  app.get<{ Params: { logId: string } }>(
    '/logs/:logId',
    async (request, reply) => {
      const [log] = await getConversationLogSummaries(undefined, 1, undefined, {
        logId: request.params.logId,
      });
      if (!log) {
        return reply.code(404).send({ error: '日志不存在' });
      }
      return log;
    },
  );

  app.get<{ Params: { requestId: string } }>(
    '/logs/by-request/:requestId',
    async (request, reply) => {
      const [log] = await getConversationLogSummaries(undefined, 1, undefined, {
        requestId: request.params.requestId,
      });
      if (!log) {
        return reply.code(404).send({ error: '日志不存在' });
      }
      return log;
    },
  );
}
