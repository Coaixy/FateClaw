import { submitTurnOnce, isSubmissionId } from '#modules/chat/chat-submission';
import { FastifyInstance } from 'fastify';
import type {
  ChatSessionSendRequestDto,
  QueryProcessStepDto,
} from '@fateclaw/contracts/chat';

import {
  archiveOwnedChatSession,
  findCreatedSession,
  createChatSessionForOwnedUser,
  cancelOwnedChatSessionMessage,
  getOwnedChatSessionMessages,
  getOwnedChatSessionQueryProcessSource,
  getSharedChatSessionByShareToken,
  listArchivedChatSessionsForOwnedUser,
  listChatSessionsByClientForOwnedUser,
  listChatSessionsForOwnedUser,
  listOwnedChatSessionBoards,
  renameOwnedChatSession,
  restoreOwnedArchivedChatSession,
  shareOwnedChatSessionForUser,
  sendOwnedChatSessionMessage,
} from '#modules/chat/chat-session-service';
import { toQueryProcessResponseDto } from '#contracts-adapter/chat-contract';
import { normalizeChatSessionMessageBody } from '#modules/chat/pasted-board-input';

interface TraceLikeEntry {
  type?: unknown;
  timestamp?: unknown;
  tool?: unknown;
  toolName?: unknown;
  args?: unknown;
}

function toTraceEntries(value: unknown): TraceLikeEntry[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is TraceLikeEntry =>
          !!item && typeof item === 'object' && !Array.isArray(item),
      )
    : [];
}

function buildUserQueryProcess(traceEvents: unknown): QueryProcessStepDto[] {
  const events = toTraceEntries(traceEvents).sort((a, b) => {
    const left = typeof a.timestamp === 'string' ? Date.parse(a.timestamp) : 0;
    const right = typeof b.timestamp === 'string' ? Date.parse(b.timestamp) : 0;
    return left - right;
  });

  const steps: QueryProcessStepDto[] = [];

  for (const event of events) {
    const timestamp =
      typeof event.timestamp === 'string'
        ? event.timestamp
        : new Date().toISOString();

    if (event.type === 'tool_call') {
      const tool = typeof event.toolName === 'string' ? event.toolName : '';
      if (tool !== 'read') {
        continue;
      }
      const toolArgs =
        event.args && typeof event.args === 'object'
          ? (event.args as Record<string, unknown>)
          : {};
      const path =
        typeof toolArgs.path === 'string' ? toolArgs.path : undefined;
      steps.push({
        type: 'read_section',
        timestamp,
        title: '查阅 Skill',
        detail: path,
        sectionTitle: path,
      });
      continue;
    }

    if (event.type === 'pi_turn_end') {
      steps.push({
        type: 'completed',
        timestamp,
        title: '完成回复',
      });
      continue;
    }
  }

  return steps;
}

export async function chatSessionsRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/chat-sessions — 列出当前用户的站内 AI Chat 会话；可选 ?client_id= 只看某客户
  app.get<{
    Querystring: { client_id?: string };
  }>('/', async (request, reply) => {
    await request.requireAuth();
    const clientId = request.query.client_id?.trim() || undefined;
    const result = await listChatSessionsForOwnedUser(
      request.user.userId,
      clientId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.get('/archived', async (request, reply) => {
    await request.requireAuth();
    const result = await listArchivedChatSessionsForOwnedUser(
      request.user.userId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // GET /api/chat-sessions/by-client/:clientId — 某客户名下全部会话（活跃 + 已归档）
  app.get<{
    Params: { clientId: string };
  }>('/by-client/:clientId', async (request, reply) => {
    await request.requireAuth();
    const result = await listChatSessionsByClientForOwnedUser(
      request.user.userId,
      request.params.clientId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // GET /api/chat-sessions/shared/:token — 通过私密分享令牌查看只读会话
  app.get<{
    Params: { token: string };
  }>('/shared/:token', async (request, reply) => {
    const result = await getSharedChatSessionByShareToken(request.params.token);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // A lost creation response is recovered by an owner-scoped read only.
  app.get<{ Params: { id: string }; Querystring: { temporary?: string } }>(
    '/created/:id',
    async (request, reply) => {
      await request.requireAuth();
      if (!isSubmissionId(request.params.id))
        return reply.code(400).send({ error: '无效的提交编号' });
      const found = await findCreatedSession(
        request.user.userId,
        request.params.id,
        request.query.temporary === 'true',
      );
      if (!found.ok)
        return reply.code(found.statusCode).send({ error: found.error });
      return found.data;
    },
  );

  // POST /api/chat-sessions — 创建当前用户的站内 AI Chat 会话
  app.post<{
    Body: { title?: string; temporary?: boolean; submission_id?: string };
  }>('/', async (request, reply) => {
    await request.requireAuth();
    if (
      request.body?.submission_id !== undefined &&
      !isSubmissionId(request.body.submission_id)
    )
      return reply.code(400).send({ error: '无效的提交编号' });
    if (
      request.body?.temporary !== undefined &&
      typeof request.body.temporary !== 'boolean'
    )
      return reply.code(400).send({ error: '无效的会话设置' });
    const title = (request.body?.title || '').trim();
    const result = await createChatSessionForOwnedUser(
      request.user.userId,
      title,
      undefined,
      {
        temporary: request.body?.temporary,
        submissionId: request.body?.submission_id,
      },
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // PATCH /api/chat-sessions/s/:sessionId — 更新会话标题
  app.patch<{
    Params: { sessionId: string };
    Body: { title: string };
  }>('/s/:sessionId', async (request, reply) => {
    await request.requireAuth();
    const title = request.body?.title?.trim();
    if (!title) {
      return reply.code(400).send({ error: '标题不能为空' });
    }
    const result = await renameOwnedChatSession(
      request.user.userId,
      request.params.sessionId,
      title,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // DELETE /api/chat-sessions/s/:sessionId — 归档会话（保留旧 DELETE 路径）
  app.delete<{
    Params: { sessionId: string };
  }>('/s/:sessionId', async (request, reply) => {
    await request.requireAuth();
    const result = await archiveOwnedChatSession(
      request.user.userId,
      request.params.sessionId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // POST /api/chat-sessions/s/:sessionId/restore — 恢复已归档会话
  app.post<{
    Params: { sessionId: string };
  }>('/s/:sessionId/restore', async (request, reply) => {
    await request.requireAuth();
    const result = await restoreOwnedArchivedChatSession(
      request.user.userId,
      request.params.sessionId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // POST /api/chat-sessions/s/:sessionId/share — 生成或复用会话分享链接
  app.post<{
    Params: { sessionId: string };
  }>('/s/:sessionId/share', async (request, reply) => {
    await request.requireAuth();
    const result = await shareOwnedChatSessionForUser(
      request.user.userId,
      request.params.sessionId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // GET /api/chat-sessions/s/:sessionId/messages — 获取会话消息
  app.get<{
    Params: { sessionId: string };
    Querystring: { limit?: string; before?: string; before_id?: string };
  }>('/s/:sessionId/messages', async (request, reply) => {
    await request.requireAuth();
    const limit = Math.min(
      parseInt(request.query.limit || '50', 10) || 50,
      200,
    );
    const result = await getOwnedChatSessionMessages(
      request.user.userId,
      request.params.sessionId,
      limit,
      request.query.before || undefined,
      request.query.before_id || undefined,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // GET /api/chat-sessions/s/:sessionId/boards — List selectable board summaries.
  app.get<{
    Params: { sessionId: string };
  }>('/s/:sessionId/boards', async (request, reply) => {
    await request.requireAuth();
    const result = await listOwnedChatSessionBoards(
      request.user.userId,
      request.params.sessionId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  // GET /api/chat-sessions/s/:sessionId/messages/:messageId/query-process — 用户态查询过程（脱敏）
  app.get<{
    Params: { sessionId: string; messageId: string };
  }>(
    '/s/:sessionId/messages/:messageId/query-process',
    async (request, reply) => {
      await request.requireAuth();
      const result = await getOwnedChatSessionQueryProcessSource(
        request.user.userId,
        request.params.sessionId,
        request.params.messageId,
      );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      if (!result.data.available || result.data.request_id == null) {
        return toQueryProcessResponseDto({
          available: false,
          request_id: null,
          timeline: [],
        });
      }
      const timeline = buildUserQueryProcess(result.data.trace_events);
      return toQueryProcessResponseDto({
        available: timeline.length > 0,
        request_id: result.data.request_id,
        timeline,
      });
    },
  );

  // POST /api/chat-sessions/s/:sessionId/messages — 发送消息
  app.post<{
    Params: { sessionId: string };
    Body: ChatSessionSendRequestDto;
  }>(
    '/s/:sessionId/messages',
    {
      config: {
        // 这个接口会等待 AI 完整回复；断连时压缩流容易产生 Premature close 噪声。
        compress: false,
      },
    },
    async (request, reply) => {
      await request.requireAuth();
      const normalized = normalizeChatSessionMessageBody(request.body);
      if (!normalized.ok) {
        return reply
          .code(normalized.statusCode)
          .send({ error: normalized.error });
      }
      const userId = request.user.userId;
      const sessionId = request.params.sessionId;
      const submissionId = request.body.submission_id;
      const result =
        submissionId === undefined
          ? await sendOwnedChatSessionMessage(
              userId,
              sessionId,
              normalized.data,
            )
          : await submitTurnOnce(
              { userId, sessionId, submissionId, input: normalized.data },
              (reservedRequestId) =>
                sendOwnedChatSessionMessage(
                  userId,
                  sessionId,
                  normalized.data,
                  { reservedRequestId },
                ),
            );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  // POST /api/chat-sessions/s/:sessionId/messages/cancel — 中断当前 AI Chat 输出
  app.post<{
    Params: { sessionId: string };
  }>('/s/:sessionId/messages/cancel', async (request, reply) => {
    await request.requireAuth();
    const result = await cancelOwnedChatSessionMessage(
      request.user.userId,
      request.params.sessionId,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });
}
