import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';

const change = z.union([
  z.strictObject({
    revision: z.number().int().min(0),
    tags: z.array(z.string().trim().min(1).max(24)).max(12),
    note: z.string().trim().max(2000),
  }),
  z.strictObject({
    revision: z.number().int().positive(),
    remove: z.literal(true),
  }),
]);
export async function changeBookmark(
  owner: string,
  id: string,
  value: unknown,
) {
  const parsed = change.safeParse(value);
  if (!parsed.success) return false;
  const item = parsed.data;
  const db = getDbPool();
  if ('remove' in item) {
    return Boolean(
      (
        await db.query(
          'DELETE FROM chart_bookmarks WHERE owner_id=$1 AND version_id=$2 AND revision=$3',
          [owner, id, item.revision],
        )
      ).rowCount,
    );
  }
  const result = await db.query(
    `INSERT INTO chart_bookmarks(owner_id,version_id,tags,note)
    SELECT v.user_id,v.id,$3,$4 FROM chart_versions v JOIN charts c ON c.id=v.chart_id
    WHERE v.user_id=$1 AND v.id=$2 AND c.archived_at IS NULL AND c.temporary_session_id IS NULL
    AND ($5::int=0 OR EXISTS(SELECT 1 FROM chart_bookmarks WHERE owner_id=$1 AND version_id=$2 AND revision=$5))
    ON CONFLICT(owner_id,version_id) DO UPDATE SET tags=excluded.tags,note=excluded.note,updated_at=now(),revision=chart_bookmarks.revision+1
    WHERE chart_bookmarks.revision=$5`,
    [owner, id, [...new Set(item.tags)], item.note, item.revision],
  );
  return Boolean(result.rowCount);
}
export async function bookmarkRoutes(app: FastifyInstance) {
  const path = '/boards/:id/bookmark';
  type Params = { id: string };
  app.get<{ Params: Params }>(path, async (req) => {
    await req.requireAuth();
    const {
      rows: [bookmark],
    } = await getDbPool().query(
      `SELECT tags,note,revision FROM chart_bookmarks WHERE owner_id=$1 AND version_id=$2`,
      [req.user.userId, req.params.id],
    );
    return { bookmark: bookmark ?? null };
  });
  app.put<{ Params: Params }>(path, async (req, reply) => {
    await req.requireAuth();
    if (!(await changeBookmark(req.user.userId, req.params.id, req.body)))
      return reply
        .code(409)
        .send({ error: '收藏已变化或原盘不可用，请重新打开核对。' });
    return { success: true };
  });
}
