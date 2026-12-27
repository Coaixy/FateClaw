import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';
import { getOwnedOriginalBoard } from './chat-session-history.js';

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
  session: string,
  id: string,
  value: unknown,
) {
  const parsed = change.safeParse(value);
  if (!parsed.success || session.startsWith('session-temp-')) return false;
  const item = parsed.data;
  const db = getDbPool();
  if ('remove' in item) {
    return Boolean(
      (
        await db.query(
          'DELETE FROM chart_bookmarks WHERE owner_id=$1 AND session_id=$2 AND message_id=$3 AND revision=$4',
          [owner, session, id, item.revision],
        )
      ).rowCount,
    );
  }
  const original = await getOwnedOriginalBoard(owner, session, id);
  if (!original.ok) return false;
  const result = await db.query(
    `INSERT INTO chart_bookmarks(owner_id,session_id,account_id,message_id,tags,note)
 SELECT s.user_id,s.id,s.account_id,m.id,$4,$5 FROM chat_sessions s JOIN messages m ON m.session_id=s.id AND m.account_id=s.account_id
 WHERE s.user_id=$1 AND s.id=$2 AND m.id=$3 AND s.deleted_at IS NULL AND m.deleted_at IS NULL AND s.account_id='web:'||$1
 AND ($6::int=0 OR EXISTS(SELECT 1 FROM chart_bookmarks WHERE owner_id=$1 AND session_id=$2 AND message_id=$3 AND revision=$6))
 FOR SHARE OF s,m
 ON CONFLICT(owner_id,session_id,message_id) DO UPDATE SET tags=excluded.tags,note=excluded.note,updated_at=now(),revision=chart_bookmarks.revision+1
 WHERE chart_bookmarks.revision=$6`,
    [owner, session, id, [...new Set(item.tags)], item.note, item.revision],
  );
  return Boolean(result.rowCount);
}
export async function bookmarkRoutes(app: FastifyInstance) {
  const path = '/s/:sessionId/boards/:id/bookmark';
  type Params = { sessionId: string; id: string };
  app.get<{ Params: Params }>(path, async (req) => {
    await req.requireAuth();
    const {
      rows: [bookmark],
    } = await getDbPool().query(
      `SELECT b.tags,b.note,b.revision FROM chart_bookmarks b JOIN chat_sessions s ON s.id=b.session_id AND s.user_id=b.owner_id AND s.account_id=b.account_id
    WHERE b.owner_id=$1 AND b.session_id=$2 AND b.message_id=$3 AND s.deleted_at IS NULL`,
      [req.user.userId, req.params.sessionId, req.params.id],
    );
    return { bookmark: bookmark ?? null };
  });
  app.put<{ Params: Params }>(path, async (req, reply) => {
    await req.requireAuth();
    if (
      !(await changeBookmark(
        req.user.userId,
        req.params.sessionId,
        req.params.id,
        req.body,
      ))
    )
      return reply
        .code(409)
        .send({ error: '收藏已变化或原盘不可用，请重新打开核对。' });
    return { success: true };
  });
}
