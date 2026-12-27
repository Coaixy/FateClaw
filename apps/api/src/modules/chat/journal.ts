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

// Resolve the exact, still-visible question and delivery on every operation.
// No journal text is inserted into messages or selected by the AI runtime.
const source = `FROM agent_requests a
 JOIN chat_sessions s ON s.id=a.session_id AND s.account_id=a.account_id AND s.user_id=a.owner_user_id
 JOIN messages q ON q.account_id=s.account_id AND q.session_id=s.id AND q.id=a.user_message_id AND q.user_id=s.user_id AND NOT q.is_bot_message AND q.deleted_at IS NULL
 JOIN agent_result_deliveries d ON d.request_id=a.request_id AND d.account_id=a.account_id AND d.delivered
 JOIN messages m ON m.session_id=s.id AND m.account_id=s.account_id AND m.id=d.final_message_id AND m.is_bot_message AND m.metadata->>'request_id'=a.request_id AND m.metadata->>'kind'='final' AND m.deleted_at IS NULL
 LEFT JOIN reading_matters j ON j.request_id=a.request_id AND j.owner_id=a.owner_user_id AND j.session_id=s.id
 WHERE a.owner_user_id=$1 AND a.account_id='web:'||$1 AND s.deleted_at IS NULL AND s.id NOT LIKE 'session-temp-%' AND a.outcome='success'`;
const projection =
  `SELECT a.request_id,s.id AS session_id,m.id AS reply_id,q.content AS question,m.content AS answer,
 coalesce(j.title,left(q.content,80)) AS title,j.request_id IS NOT NULL AS pinned,m.timestamp AS created_at,
 coalesce(m.metadata#>'{reading,boardMessageIds}',CASE WHEN m.metadata#>>'{reading,boardMessageId}' IS NOT NULL THEN jsonb_build_array(m.metadata#>>'{reading,boardMessageId}') ELSE '[]'::jsonb END) AS board_ids,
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
      'SELECT s.id,q.id question,m.id reply ' +
        source +
        ' AND a.request_id=$2 FOR SHARE OF s,m,q',
      [user, id],
    );
    if (!row) return false;
    if (edit.action === 'pin') {
      await db.query(
        `INSERT INTO reading_matters(request_id,owner_id,session_id,question_id,reply_id,title) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(request_id) DO UPDATE SET title=excluded.title,updated_at=now() WHERE reading_matters.owner_id=excluded.owner_id`,
        [id, user, row.id, row.question, row.reply, edit.title],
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
