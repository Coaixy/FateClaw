import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  ReadingMatterDto,
  MatterChangeDto,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';

const change = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('pin'),
    title: z.string().trim().min(1).max(80),
  }),
  z.strictObject({
    action: z.literal('append'),
    id: z.uuid(),
    content: z.string().trim().min(1).max(3000),
  }),
  z.strictObject({ action: z.literal('remove') }),
]);

const source = `FROM turns a
 JOIN chat_sessions s ON s.id=a.session_id AND s.user_id=a.owner_user_id
 JOIN messages q ON q.session_id=s.id AND q.id=a.user_message_id AND q.user_id=s.user_id AND q.role='user' AND q.deleted_at IS NULL
 JOIN messages m ON m.session_id=s.id AND m.id=a.final_message_id AND m.role='assistant' AND m.metadata->>'request_id'=a.request_id AND m.metadata->>'kind'='final' AND m.deleted_at IS NULL
 LEFT JOIN reading_matters j ON j.request_id=a.request_id AND j.owner_id=a.owner_user_id
 WHERE a.owner_user_id=$1 AND s.deleted_at IS NULL AND NOT s.temporary AND a.outcome='success'`;
const projection =
  `SELECT a.request_id,s.id AS session_id,m.id AS reply_id,q.content AS question,m.content AS answer,
 coalesce(j.title,left(q.content,80)) AS title,j.request_id IS NOT NULL AS pinned,m.timestamp AS created_at,
 ARRAY(SELECT jsonb_array_elements_text(m.metadata->'reading'->'chartVersionIds')) AS board_ids,
 coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'content',u.content,'created_at',u.created_at) ORDER BY u.created_at,u.id) FROM reading_updates u WHERE u.request_id=j.request_id),'[]'::jsonb) AS updates ` +
  source;

export async function listMatters(user: string, page = 0) {
  return (
    await getDbPool().query<ReadingMatterDto>(
      projection +
        ' AND j.request_id IS NOT NULL ORDER BY j.updated_at DESC,a.request_id DESC LIMIT 20 OFFSET $2',
      [user, page * 20],
    )
  ).rows;
}
export async function getMatter(user: string, id: string) {
  return (
    await getDbPool().query<ReadingMatterDto>(
      projection + ' AND a.request_id=$2',
      [user, id],
    )
  ).rows[0];
}
export async function changeMatter(
  user: string,
  id: string,
  input: MatterChangeDto,
) {
  const parsed = change.safeParse(input);
  if (!parsed.success) return false;
  const edit = parsed.data;
  return transaction(async (db) => {
    const {
      rows: [row],
    } = await db.query(
      'SELECT 1 ' + source + ' AND a.request_id=$2 FOR SHARE OF s,m,q',
      [user, id],
    );
    if (!row) return false;
    if (edit.action === 'pin') {
      await db.query(
        `INSERT INTO reading_matters(request_id,owner_id,title) VALUES($1,$2,$3)
   ON CONFLICT(request_id) DO UPDATE SET title=excluded.title,updated_at=now() WHERE reading_matters.owner_id=excluded.owner_id`,
        [id, user, edit.title],
      );
      return true;
    }
    if (edit.action === 'remove')
      return Boolean(
        (
          await db.query(
            'DELETE FROM reading_matters WHERE request_id=$1 AND owner_id=$2',
            [id, user],
          )
        ).rowCount,
      );
    const target = await db.query(
      'SELECT 1 FROM reading_matters WHERE request_id=$1 AND owner_id=$2 FOR UPDATE',
      [id, user],
    );
    if (!target.rowCount) return false;
    const wrote = await db.query(
      'INSERT INTO reading_updates(request_id,id,content) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [id, edit.id, edit.content],
    );
    if (!wrote.rowCount)
      return Boolean(
        (
          await db.query(
            'SELECT 1 FROM reading_updates WHERE request_id=$1 AND id=$2 AND content=$3',
            [id, edit.id, edit.content],
          )
        ).rowCount,
      );
    await db.query(
      'UPDATE reading_matters SET updated_at=now() WHERE request_id=$1',
      [id],
    );
    return true;
  });
}
export async function journalRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { page?: string } }>(
    '/matters',
    async (req, reply) => {
      await req.requireAuth();
      const page = Number(req.query.page ?? 0);
      if (!Number.isSafeInteger(page) || page < 0 || page > 1000000)
        return reply.code(400).send({ error: '页码不正确' });
      return listMatters(req.user.userId, page);
    },
  );
  app.get<{ Params: { id: string } }>('/matters/:id', async (req, reply) => {
    await req.requireAuth();
    return (
      (await getMatter(req.user.userId, req.params.id)) ??
      reply.code(404).send({ error: '原对话不可用' })
    );
  });
  app.post<{ Params: { id: string }; Body: MatterChangeDto }>(
    '/matters/:id',
    async (req, reply) => {
      await req.requireAuth();
      if (!(await changeMatter(req.user.userId, req.params.id, req.body)))
        return reply
          .code(409)
          .send({ error: '请检查事项内容或重新打开原对话' });
      return { success: true };
    },
  );
}
