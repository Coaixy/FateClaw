import { z } from 'zod';
import { SkillContentValidationError } from '@fateclaw/contracts/skills/content';
import { SKILL_LIMITS } from '#modules/system/runtime-policy';
import { SkillRevisionConflictError } from '#modules/skills/skill-errors';
import { parseBundleFilesPayload } from '#modules/skills/validate-files';
import {
  saveSiteSkillDraft,
  setPlatformSkillRelease,
  trashPlatformSkill,
  restorePlatformSkill,
} from '#infrastructure/repositories/platform-skills-repository';
import type { FastifyInstance } from 'fastify';
import {
  getCustomSkillForAdmin,
  getCustomSkillsForAdmin,
  hasOfficialSkill,
  listAdminGlobalSkills,
  setSkillGlobalEnabled,
} from '#modules/admin/admin-service';
export async function adminSkillsRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/admin/skills/custom — 查看所有用户自定义知识技能
  app.get('/skills/custom', async (request) => {
    const query = request.query as {
      user_id?: string;
    };
    return getCustomSkillsForAdmin({
      userId: query.user_id,
    });
  });

  // GET /api/admin/skills/custom/:id — 查看单个用户自定义知识技能详情
  app.get<{ Params: { id: string } }>(
    '/skills/custom/:id',
    async (request, reply) => {
      const { id } = request.params;
      const skill = await getCustomSkillForAdmin(id);
      if (!skill) {
        return reply.code(404).send({ error: '技能不存在' });
      }
      return skill;
    },
  );

  app.get('/skills/trash', async () =>
    getCustomSkillsForAdmin({ trashed: true }),
  );
  const deleteSchema = z.strictObject({
    revision_id: z.string().min(1).nullable(),
  });
  app.delete<{ Params: { id: string } }>(
    '/skills/custom/:id',
    async (request, reply) => {
      const body = deleteSchema.safeParse(request.body);
      if (!body.success)
        return reply.code(400).send({ error: '缺少当前技能版本' });
      const result = await trashPlatformSkill(
        request.params.id,
        body.data.revision_id,
      );
      if (result === 'missing')
        return reply.code(404).send({ error: '技能不存在或已删除' });
      if (result === 'stale')
        return reply.code(409).send({ error: '技能已更新，请刷新后再删除' });
      return { success: true };
    },
  );
  app.post<{ Params: { id: string } }>(
    '/skills/custom/:id/restore',
    async (request, reply) => {
      const result = await restorePlatformSkill(request.params.id);
      if (result === 'missing')
        return reply.code(404).send({ error: '回收站中没有该技能' });
      return { success: true };
    },
  );

  const draftSchema = z.strictObject({
    name: z.string().trim().min(1).max(80),
    files: z.array(z.unknown()),
    existing: z
      .strictObject({ id: z.string().min(1), baseRevision: z.string().min(1) })
      .optional(),
  });
  app.post(
    '/skills/drafts',
    {
      bodyLimit: 6 * SKILL_LIMITS.maxTotalChars + 1024 * 1024,
    },
    async (request, reply) => {
      if (request.adminPrincipal?.role !== 'owner')
        return reply.code(403).send({ error: '仅站点所有者可编辑技能' });
      const body = draftSchema.safeParse(request.body);
      if (!body.success)
        return reply.code(400).send({ error: '请核对名称、文件和修订版本。' });
      let files;
      try {
        files = parseBundleFilesPayload(body.data.files);
      } catch (error) {
        return reply.code(400).send({
          error: error instanceof Error ? error.message : '文件超过限制',
        });
      }
      if (!files)
        return reply.code(400).send({ error: '请输入有效的技能文件。' });
      try {
        const id = await saveSiteSkillDraft({ ...body.data, files });
        return await getCustomSkillForAdmin(id);
      } catch (error) {
        if (error instanceof SkillContentValidationError)
          return reply.code(400).send({ error: error.message });
        if (error instanceof SkillRevisionConflictError)
          return reply.code(409).send({
            error: '无法更新该版本，请刷新后核对。历史技能可另存为站点副本。',
          });
        throw error;
      }
    },
  );

  // Owner explicitly chooses the exact reviewed revision, or withdraws it.
  app.put<{ Params: { id: string }; Body: { revision_id?: unknown } }>(
    '/skills/custom/:id/release',
    async (request, reply) => {
      if (request.adminPrincipal?.role !== 'owner')
        return reply.code(403).send({ error: '仅站点所有者可发布技能' });
      const revision = request.body?.revision_id;
      if (
        revision !== null &&
        (typeof revision !== 'string' || !revision.trim())
      )
        return reply.code(400).send({ error: '请选择要发布的版本' });
      const result = await setPlatformSkillRelease(request.params.id, revision);
      if (result === 'missing')
        return reply.code(404).send({ error: '技能不存在' });
      if (result === 'stale')
        return reply
          .code(409)
          .send({ error: '该版本尚未入库或已更新，请刷新后重新核对。' });
      if (result === 'duplicate')
        return reply
          .code(409)
          .send({ error: '已有同目录名的技能在使用，请先停用旧技能。' });
      const updated = await getCustomSkillForAdmin(request.params.id);
      if (!updated) return reply.code(404).send({ error: '技能不存在' });
      return updated;
    },
  );

  // GET /api/admin/skills/global — 查看所有系统排盘的全局开关状态
  // 以文件系统为主，数据库配置为辅
  app.get('/skills/global', async () => {
    return listAdminGlobalSkills();
  });

  for (const action of ['enable', 'disable'] as const) {
    app.post<{ Params: { name: string } }>(
      '/skills/global/:name/' + action,
      async (request, reply) => {
        const { name } = request.params;
        if (!hasOfficialSkill(name))
          return reply.code(404).send({ error: '找不到这个排盘技能' });
        await setSkillGlobalEnabled(name, action === 'enable');
        return { success: true };
      },
    );
  }
}
