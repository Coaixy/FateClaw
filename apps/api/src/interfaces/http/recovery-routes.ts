import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';
import { recoveryPage, recoveryScript } from './recovery-page.js';

const query = z
  .object({
    section: z.enum(['sessions', 'messages', 'ledger']).default('sessions'),
    session: z.string().min(1).max(256).optional(),
    before: z.string().min(1).max(512).optional(),
  })
  .strict();

const history = `SELECT s.id,s.title,s.updated_at AS time FROM chat_sessions s
 WHERE s.account_id='web:'||$1 AND s.user_id=$1 AND s.deleted_at IS NULL
 AND s.id NOT LIKE 'openapi:%' AND ($2::text IS NULL OR (s.updated_at,s.id)<
  (SELECT c.updated_at,c.id FROM chat_sessions c WHERE c.user_id=$1 AND c.account_id=s.account_id AND c.id=$2 AND c.deleted_at IS NULL))
 ORDER BY s.updated_at DESC,s.id DESC LIMIT 31`;
const lines = `SELECT m.id,m.content,m.timestamp AS time,m.is_bot_message AS assistant
 FROM messages m JOIN chat_sessions s ON s.id=m.session_id AND s.account_id=m.account_id AND s.user_id=m.user_id
 WHERE s.account_id='web:'||$1 AND s.user_id=$1 AND s.deleted_at IS NULL AND s.id=$3 AND s.id NOT LIKE 'openapi:%'
 AND m.deleted_at IS NULL AND (NOT m.is_bot_message OR m.metadata->>'kind' IN ('final','error','board_result'))
 AND ($2::text IS NULL OR m.session_sequence<(SELECT p.session_sequence FROM messages p WHERE p.id=$2 AND p.session_id=s.id AND p.account_id=s.account_id AND p.user_id=$1 AND p.deleted_at IS NULL))
 ORDER BY m.session_sequence DESC LIMIT 31`;
const ledger = `SELECT w.id,w.created_at AS time,w.kind,w.amount_coins AS amount,w.request_id AS request
 FROM wallet_transactions w WHERE w.user_id=$1 AND w.amount_coins<>0
 AND ($2::text IS NULL OR (w.created_at,w.id)<(SELECT t.created_at,t.id FROM wallet_transactions t WHERE t.user_id=$1 AND t.id=$2))
 ORDER BY w.created_at DESC,w.id DESC LIMIT 31`;

export async function recoveryRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_req, reply) => {
    reply
      .header('Cache-Control', 'private, no-store')
      .header('X-LetFate-Mode', 'read-only')
      .header(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      )
      .header('X-Content-Type-Options', 'nosniff');
  });
  app.get('/api/health', async () => ({ status: 'ok', mode: 'read-only' }));
  app.get('/api/ready', async (_, reply) => {
    const {
      rows: [status],
    } = await getDbPool()
      .query(`SELECT current_setting('transaction_read_only')='on'
    AND to_regclass('messages') IS NOT NULL AND to_regclass('wallet_transactions') IS NOT NULL
    AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='messages' AND column_name='session_sequence') AS ready`);
    if (!status.ready) reply.code(503);
    return {
      status: status.ready ? 'ready' : 'unavailable',
      mode: 'read-only',
    };
  });
  app.get('/api/recovery', async (req, reply) => {
    await req.requireAuth();
    const parsed = query.safeParse(req.query);
    if (
      !parsed.success ||
      (parsed.data.section === 'messages' && !parsed.data.session)
    )
      return reply.code(400).send({ error: '请检查查询范围' });
    const { section, before, session } = parsed.data;
    const values = [req.user.userId, before ?? null];
    const { rows } = await getDbPool().query(
      section === 'messages' ? lines : section === 'ledger' ? ledger : history,
      section === 'messages' ? [...values, session] : values,
    );
    return {
      items: rows.slice(0, 30),
      next: rows.length > 30 ? rows[29].id : undefined,
    };
  });
  app.get('/recovery.js', async (_, reply) =>
    reply.type('text/javascript; charset=utf-8').send(recoveryScript),
  );
  app.get('/', async (_, reply) =>
    reply.type('text/html; charset=utf-8').send(recoveryPage),
  );
  // Do not register any write route, including providers that deliver a callback via GET.
  app.setNotFoundHandler(async (req, reply) => {
    if (
      req.method === 'GET' &&
      !req.url.startsWith('/api') &&
      req.headers.accept?.includes('text/html')
    )
      return reply.redirect('/');
    return reply
      .code(503)
      .header('Retry-After', '300')
      .send({ error: '站点正在只读维护，请稍后再试。' });
  });
}
