import { FastifyInstance } from 'fastify';

import {
  deleteOwnedAccountAndRuntime,
  getOwnedSoulContent,
  getOwnedUserSoulContent,
  getSafeOwnedAccount,
  listSafeAccountsForUser,
  updateOwnedSoulContent,
  updateOwnedUserSoulEditEnabled,
  updateOwnedUserSoulContent,
} from '#modules/account/account-http-service';

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  app.get('/', async (request) => {
    await request.requireAuth();
    return listSafeAccountsForUser(request.user.userId);
  });

  app.get('/me/soul', async (request, reply) => {
    await request.requireAuth();
    const result = await getOwnedUserSoulContent(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.put<{
    Body: { content: string; edit_enabled?: boolean; base_hash?: string };
  }>('/me/soul', async (request, reply) => {
    await request.requireAuth();
    const {
      content,
      edit_enabled: editEnabled,
      base_hash: baseHash,
    } = request.body as {
      content: string;
      edit_enabled?: boolean;
      base_hash?: string;
    };
    if (typeof content !== 'string') {
      return reply.code(400).send({ error: '缺少 content 字段' });
    }
    if (editEnabled !== undefined && typeof editEnabled !== 'boolean') {
      return reply.code(400).send({ error: 'edit_enabled 必须是布尔值' });
    }
    if (
      baseHash !== undefined &&
      (typeof baseHash !== 'string' || !/^[a-f0-9]{64}$/i.test(baseHash))
    )
      return reply.code(400).send({ error: 'base_hash 格式不正确' });
    const result = await updateOwnedUserSoulContent(
      request.user.userId,
      content,
      editEnabled,
      baseHash,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.put<{ Body: { edit_enabled: boolean } }>(
    '/me/soul/edit-enabled',
    async (request, reply) => {
      await request.requireAuth();
      const { edit_enabled: editEnabled } = request.body as {
        edit_enabled: boolean;
      };
      if (typeof editEnabled !== 'boolean') {
        return reply.code(400).send({ error: 'edit_enabled 必须是布尔值' });
      }
      const result = await updateOwnedUserSoulEditEnabled(
        request.user.userId,
        editEnabled,
      );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.get<{ Params: { id: string } }>('/:id', async (request, reply) => {
    await request.requireAuth();
    const account = await getSafeOwnedAccount(
      request.user.userId,
      request.params.id,
    );
    if (!account) {
      return reply.code(404).send({ error: '账号不存在' });
    }
    return account;
  });

  app.get<{ Params: { id: string } }>('/:id/soul', async (request, reply) => {
    await request.requireAuth();
    const result = await getOwnedSoulContent(
      request.user.userId,
      request.params.id,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  app.put<{ Params: { id: string }; Body: { content: string } }>(
    '/:id/soul',
    async (request, reply) => {
      await request.requireAuth();
      const { content } = request.body as { content: string };
      if (typeof content !== 'string') {
        return reply.code(400).send({ error: '缺少 content 字段' });
      }
      const result = await updateOwnedSoulContent(
        request.user.userId,
        request.params.id,
        content,
      );
      if (!result.ok) {
        return reply.code(result.statusCode).send({ error: result.error });
      }
      return result.data;
    },
  );

  app.delete<{ Params: { id: string } }>('/:id', async (request, reply) => {
    await request.requireAuth();
    const result = await deleteOwnedAccountAndRuntime(
      request.user.userId,
      request.params.id,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });
}
