import { z } from 'zod';
import { FastifyInstance } from 'fastify';

import {
  getTurnPermissions,
  getOwnedUserSoulContent,
  updateOwnedUserSoulEditEnabled,
  updateOwnedUserSoulContent,
} from '#modules/profile/profile-service';

export async function profileRoutes(app: FastifyInstance): Promise<void> {
  app.get('/turn-permissions', async (request, reply) => {
    await request.requireAuth();
    reply.header('Cache-Control', 'private, no-store');
    const result = await getTurnPermissions(request.user.userId);
    if (!result.ok)
      return reply.code(result.statusCode).send({ error: result.error });
    return result.data;
  });

  app.get('/soul', async (request, reply) => {
    await request.requireAuth();
    reply.header('Cache-Control', 'private, no-store');
    const result = await getOwnedUserSoulContent(request.user.userId);
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  const contentChange = z.strictObject({
    content: z.string().max(50000),
    base_hash: z.string().regex(/^[a-f0-9]{64}$/),
  });
  app.put('/soul', async (request, reply) => {
    await request.requireAuth();
    const parsed = contentChange.safeParse(request.body);
    if (!parsed.success)
      return reply
        .code(400)
        .send({
          error: '请提供固定资料和读取时的版本，正文不能超过 50000 字符。',
        });
    const result = await updateOwnedUserSoulContent(
      request.user.userId,
      parsed.data.content,
      parsed.data.base_hash,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });

  const permission = z.strictObject({ edit_enabled: z.boolean() });
  app.put('/soul/edit-enabled', async (request, reply) => {
    await request.requireAuth();
    const parsed = permission.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({ error: '请确认固定资料的编辑权限。' });
    const editEnabled = parsed.data.edit_enabled;
    const result = await updateOwnedUserSoulEditEnabled(
      request.user.userId,
      editEnabled,
    );
    if (!result.ok) {
      return reply.code(result.statusCode).send({ error: result.error });
    }
    return result.data;
  });
}
