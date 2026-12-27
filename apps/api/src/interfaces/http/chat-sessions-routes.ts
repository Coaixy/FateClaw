import { bookmarkRoutes } from '#modules/chat/bookmarks';
import { journalRoutes } from '#modules/chat/journal';
import { searchOwnedBoards } from '#modules/chat/board-search';
import type { BoardSearchDto } from '@fateclaw/contracts/chat';
import {
  listShareLinks,
  previewShare,
  revokeShare,
} from '#modules/chat/scoped-shares';
import type { ShareScopeDto } from '@fateclaw/contracts/chat';
import { readTurn } from '#runtime/turns/snapshot';
import { getDbPool } from '#infrastructure/db-pool';
import { submitTurnOnce, isSubmissionId } from '#modules/chat/chat-submission';
import { FastifyInstance } from 'fastify';
import type { ChatSessionSendRequestDto } from '@fateclaw/contracts/chat';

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
  getOwnedOriginalBoard,
  listOwnedChatSessionBoards,
  renameOwnedChatSession,
  restoreOwnedArchivedChatSession,
  shareOwnedChatSessionForUser,
  sendOwnedChatSessionMessage,
} from '#modules/chat/chat-session-service';
import { getOwnedSession } from '#modules/chat/chat-session-access';
import {
  toChatSessionDto,
  toQueryProcessResponseDto,
} from '#contracts-adapter/chat-contract';
import { normalizeChatSessionMessageBody } from '#modules/chat/pasted-board-input';

export async function chatSessionsRoutes(app: FastifyInstance): Promise<void> {
  await journalRoutes(app);
  await bookmarkRoutes(app);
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

  app.post<{ Body: BoardSearchDto }>(
    '/boards/search',
    async (request, reply) => {
      await request.requireAuth();
      const result = await searchOwnedBoards(request.user.userId, request.body);
      if (!result.ok)
        return reply.code(result.statusCode).send({ error: result.error });
      return result.data;
    },
  );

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
    reply.header('Cache-Control', 'private, no-store');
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

  app.get<{ Params: { sessionId: string } }>(
    '/s/:sessionId',
    async (request, reply) => {
      await request.requireAuth();
      const result = await getOwnedSession(
        request.user.userId,
        request.params.sessionId,
      );
      if (!result.ok) return reply.code(404).send({ error: '会话不可用' });
      return toChatSessionDto(result.data);
    },
  );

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

  app.get<{ Params: { sessionId: string } }>(
    '/s/:sessionId/shares',
    async (request, _reply) => {
      await request.requireAuth();
      return listShareLinks(request.user.userId, request.params.sessionId);
    },
  );
  app.delete<{ Params: { sessionId: string; id: string } }>(
    '/s/:sessionId/shares/:id',
    async (request, reply) => {
      await request.requireAuth();
      const success = await revokeShare(
        request.user.userId,
        request.params.sessionId,
        request.params.id,
      );
      if (!success) return reply.code(404).send({ error: '分享链接已失效' });
      return { success };
    },
  );
  app.post<{ Params: { sessionId: string }; Body: ShareScopeDto }>(
    '/s/:sessionId/share/preview',
    async (request, reply) => {
      await request.requireAuth();
      const result = await previewShare(
        request.user.userId,
        request.params.sessionId,
        request.body,
      );
      if (!result.ok)
        return reply.code(result.statusCode).send({ error: result.error });
      return result.data;
    },
  );
  app.post<{
    Body: { scope: ShareScopeDto; digest: string };
    Params: { sessionId: string };
  }>('/s/:sessionId/share', async (request, reply) => {
    await request.requireAuth();
    const result = await shareOwnedChatSessionForUser(
      request.user.userId,
      request.params.sessionId,
      request.body?.scope,
      request.body?.digest,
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

  app.get<{ Params: { sessionId: string; messageId: string } }>(
    '/s/:sessionId/boards/:messageId',
    async (request, reply) => {
      await request.requireAuth();
      const result = await getOwnedOriginalBoard(
        request.user.userId,
        request.params.sessionId,
        request.params.messageId,
      );
      if (!result.ok)
        return reply.code(result.statusCode).send({ error: result.error });
      return result.data;
    },
  );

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
      return toQueryProcessResponseDto(result.data);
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
              (reservedRequestId, submission) =>
                sendOwnedChatSessionMessage(
                  userId,
                  sessionId,
                  normalized.data,
                  { reservedRequestId, submission },
                ),
            );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.get<{
    Params: { sessionId: string; id: string };
    Querystring: { after_seq?: string; epoch?: string };
  }>('/s/:sessionId/turns/:id', async (request, reply) => {
    await request.requireAuth();
    const cursor = Number(request.query.after_seq ?? 0);
    const epoch =
      request.query.epoch === undefined
        ? undefined
        : Number(request.query.epoch);
    if (
      !Number.isInteger(cursor) ||
      cursor < 0 ||
      cursor > 2147483647 ||
      (epoch !== undefined && (!Number.isSafeInteger(epoch) || epoch < 0))
    )
      return reply.code(400).send({ error: '进度位置有误' });
    const snapshot = await readTurn(
      request.user.userId,
      request.params.sessionId,
      request.params.id,
      cursor,
      epoch,
    );
    return snapshot ?? reply.code(404).send({ error: '未找到本轮对话' });
  });
  app.get<{ Params: { sessionId: string; id: string } }>(
    '/s/:sessionId/messages/receipts/:id',
    async (request, reply) => {
      await request.requireAuth();
      if (!isSubmissionId(request.params.id))
        return reply.code(400).send({ error: '无效的提交编号' });
      const {
        rows: [receipt],
      } = await getDbPool().query(
        `SELECT r.request_id FROM chat_submissions c JOIN agent_requests r
       ON r.request_id=c.request_id AND r.session_id=c.session_id AND r.owner_user_id=c.user_id
       JOIN chat_sessions s ON s.id=r.session_id AND s.user_id=r.owner_user_id AND s.deleted_at IS NULL
       WHERE c.user_id=$1 AND c.session_id=$2 AND c.submission_id=$3`,
        [request.user.userId, request.params.sessionId, request.params.id],
      );
      return receipt
        ? { accepted: true, text: '', request_id: receipt.request_id }
        : reply.code(404).send({ error: '还未收到这条消息' });
    },
  );

  // POST /api/chat-sessions/s/:sessionId/messages/cancel — 中断当前 AI Chat 输出
  app.post<{
    Params: { sessionId: string };
    Body: { request_id?: string };
  }>('/s/:sessionId/messages/cancel', async (request, reply) => {
    await request.requireAuth();
    const id = request.body?.request_id;
    if (
      id !== undefined &&
      (typeof id !== 'string' || !/^aichat-[\w-]{1,100}$/.test(id))
    )
      return reply.code(400).send({ error: '轮次编号有误' });
    const result = await cancelOwnedChatSessionMessage(
      request.user.userId,
      request.params.sessionId,
      id,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });
}
