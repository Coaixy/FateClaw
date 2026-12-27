/**
 * agent-runtime 直连数据库。
 * 替代原先通过 IPC 文件同步的方式，所有数据实时从 DB 查询。
 */

import { createHash } from 'node:crypto';
import pg from 'pg';

import { log } from './io.js';

const { Pool } = pg;
const WEB_CHAT_RUNTIME_PREFIX = 'web:';

let pool: pg.Pool | null = null;

export function getAgentDbPool(): pg.Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('缺少 DATABASE_URL 环境变量');
    pool = new Pool({
      connectionString: url,
      max: 2,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 30_000,
      query_timeout: 35_000,
      idle_in_transaction_session_timeout: 15_000,
    });
    pool.on('error', () => {
      // pg removes failed idle clients; subsequent operations acquire a new client.
      log('Database idle connection failed; client removed from pool');
    });
  }
  return pool;
}

function getUserIdFromWebChatRuntimeId(value: string): string | null {
  if (!value.startsWith(WEB_CHAT_RUNTIME_PREFIX)) return null;
  const userId = value.slice(WEB_CHAT_RUNTIME_PREFIX.length).trim();
  return userId || null;
}

/** 关闭连接池（进程退出时调用） */
export async function closeAgentDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

// ── Soul ──

export interface SoulRequestContext {
  requestId: string;
  executionId: string;
}

/** The root/request locks make a committed binding revocation precede any later Soul access. */
async function authorizeSoulRequest(
  client: pg.PoolClient,
  accountId: string,
  request: SoulRequestContext,
  writing = false,
): Promise<string> {
  if (!request.requestId || !request.executionId)
    throw new Error('Soul request identity is missing');
  const locked = await client.query(
    `SELECT root.id FROM agent_requests r
       JOIN memory_scopes actor ON actor.id=r.memory_scope->>'scopeId' AND actor.owner_user_id=r.owner_user_id
       JOIN memory_scopes root ON root.id=COALESCE(actor.parent_scope_id,actor.id)
     WHERE r.request_id=$1 AND r.execution_id=$2 AND r.account_id=$3
     FOR NO KEY UPDATE OF root`,
    [request.requestId, request.executionId, accountId],
  );
  if (!locked.rowCount) throw new Error('Soul request is no longer authorized');
  const current = await client.query<{ owner_user_id: string }>(
    `SELECT r.owner_user_id FROM agent_requests r
       JOIN chat_sessions session ON session.id=r.session_id AND session.account_id=r.account_id AND session.user_id=r.owner_user_id
       JOIN memory_scopes actor ON actor.id=r.memory_scope->>'scopeId' AND actor.owner_user_id=r.owner_user_id
       JOIN pi_session_contexts context ON context.session_id=session.id
         AND context.context_audience=COALESCE(r.memory_scope->>'contextAudience','')
         AND context.context_generation=(r.memory_scope->>'contextGeneration')::int
         AND context.reset_revision=session.memory_context_generation
     WHERE r.request_id=$1 AND r.execution_id=$2 AND r.account_id=$3 AND r.state='running'
       AND (r.engine='legacy' OR r.lease_until>clock_timestamp()) AND r.cancel_requested_at IS NULL AND r.deadline_at>clock_timestamp() AND session.deleted_at IS NULL
       AND (NOT $4::boolean OR r.engine='legacy' OR r.input->>'memoryAction'='soul')
       AND r.memory_scope->>'ownerAudience'='true' AND r.session_id NOT LIKE 'session-temp-%'
       AND actor.actor_key=r.memory_scope->>'actorKey' AND actor.audience_key=r.memory_scope->>'audienceKey'
       AND actor.binding_revision=COALESCE((r.memory_scope->>'bindingRevision')::int,1)
       AND (actor.actor_key='user:'||r.owner_user_id OR actor.bound_subject_id='self:'||r.owner_user_id AND actor.share_subject_memory)
       AND ($3='web:'||r.owner_user_id OR EXISTS(SELECT 1 FROM accounts a WHERE a.id=$3 AND a.owner_id=r.owner_user_id))
     FOR UPDATE OF r`,
    [request.requestId, request.executionId, accountId, writing],
  );
  if (!current.rows[0]) throw new Error('Soul request is no longer authorized');
  return current.rows[0].owner_user_id;
}

/**
 * 读取账号可见的用户级 Soul。
 *
 * @param accountId 当前 agent-runtime 账号 ID；站内 AI Chat 使用 web:{userId}。
 * @returns 可注入 Pi Runtime 的 Soul 内容；未配置时返回空字符串。
 * @remarks 用户级 Soul 优先于账号级历史 Soul，确保 Dashboard 维护的是唯一长期记忆来源。
 */
export async function querySoulContent(
  accountId: string,
  request?: SoulRequestContext,
): Promise<string> {
  if (!request) return readSoulContent(getAgentDbPool(), accountId);
  const client = await getAgentDbPool().connect();
  let discard = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await client.query("SET LOCAL lock_timeout='5s'");
    await authorizeSoulRequest(client, accountId, request);
    const content = await readSoulContent(client, accountId);
    await client.query('COMMIT');
    return content;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function readSoulContent(
  db: pg.Pool | pg.PoolClient,
  accountId: string,
  lock = false,
): Promise<string> {
  const webUserId = getUserIdFromWebChatRuntimeId(accountId);
  if (webUserId) {
    const userSoul = await db.query(
      `SELECT soul_content FROM users WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
      [webUserId],
    );
    const userContent =
      (userSoul.rows[0] as { soul_content: string } | undefined)
        ?.soul_content || '';
    if (userContent.trim()) return userContent;

    const { rows } = await db.query(
      `SELECT soul_content
       FROM accounts
       WHERE owner_id = $1
       ORDER BY enabled DESC, created_at ASC
       LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
      [webUserId],
    );
    if (rows.length === 0) return '';
    return (rows[0] as { soul_content: string }).soul_content || '';
  }

  if (lock) {
    await db.query('SELECT id FROM accounts WHERE id = $1 FOR UPDATE', [
      accountId,
    ]);
    await db.query(
      'SELECT id FROM users WHERE id = (SELECT owner_id FROM accounts WHERE id = $1) FOR UPDATE',
      [accountId],
    );
  }
  const { rows } = await db.query(
    `SELECT
       a.soul_content AS account_soul_content,
       u.soul_content AS user_soul_content
     FROM accounts a
     LEFT JOIN users u ON u.id = a.owner_id
     WHERE a.id = $1`,
    [accountId],
  );
  if (rows.length === 0) return '';
  const row = rows[0] as {
    account_soul_content: string | null;
    user_soul_content: string | null;
  };
  return row.user_soul_content?.trim()
    ? row.user_soul_content
    : row.account_soul_content || '';
}

/**
 * 读取当前账号对应用户是否允许 Pi 对话编辑 Soul。
 *
 * @param accountId 当前 agent-runtime 账号 ID；站内 AI Chat 使用 web:{userId}。
 * @returns true 表示本轮可以注册 edit_soul；历史账号或缺失配置默认开启。
 * @remarks 这是工具暴露层的硬权限开关，关闭时模型完全看不到 edit_soul。
 */
export async function querySoulEditEnabled(
  accountId: string,
): Promise<boolean> {
  const webUserId = getUserIdFromWebChatRuntimeId(accountId);
  if (webUserId) {
    const { rows } = await getAgentDbPool().query(
      'SELECT soul_edit_enabled FROM users WHERE id = $1',
      [webUserId],
    );
    return (
      (rows[0] as { soul_edit_enabled: boolean | null } | undefined)
        ?.soul_edit_enabled ?? true
    );
  }

  const { rows } = await getAgentDbPool().query(
    `SELECT COALESCE(u.soul_edit_enabled, true) AS soul_edit_enabled
     FROM accounts a
     LEFT JOIN users u ON u.id = a.owner_id
     WHERE a.id = $1`,
    [accountId],
  );
  return (
    (rows[0] as { soul_edit_enabled: boolean | null } | undefined)
      ?.soul_edit_enabled ?? true
  );
}

/**
 * Compare the effective Soul and replace its canonical source in one transaction.
 * Locks include legacy fallback rows because they contribute to the baseHash.
 * Serialization or deadlock conflicts require a fresh read, never a blind retry.
 */
export async function updateSoulContentDb(
  accountId: string,
  content: string,
  expectedHash: string,
  request?: SoulRequestContext,
): Promise<boolean> {
  const client = await getAgentDbPool().connect();
  let discardClient = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    let ownerUserId: string | undefined;
    if (request) {
      await client.query("SET LOCAL lock_timeout='5s'");
      ownerUserId = await authorizeSoulRequest(
        client,
        accountId,
        request,
        true,
      );
    }
    const current = await readSoulContent(client, accountId, true);
    if (ownerUserId) {
      const permission = await client.query<{ soul_edit_enabled: boolean }>(
        'SELECT soul_edit_enabled FROM users WHERE id=$1',
        [ownerUserId],
      );
      if (permission.rows[0]?.soul_edit_enabled !== true) {
        await client.query('ROLLBACK');
        return false;
      }
    }
    if (
      createHash('sha256').update(current, 'utf8').digest('hex') !==
      expectedHash
    ) {
      await client.query('ROLLBACK');
      return false;
    }
    const webUserId = getUserIdFromWebChatRuntimeId(accountId);
    let updated: pg.QueryResult;
    if (webUserId) {
      updated = await client.query(
        'UPDATE users SET soul_content = $2 WHERE id = $1',
        [webUserId, content],
      );
    } else {
      updated = await client.query(
        `UPDATE users SET soul_content = $2
         WHERE id = (SELECT owner_id FROM accounts WHERE id = $1 AND owner_id IS NOT NULL)`,
        [accountId, content],
      );
      if ((updated.rowCount ?? 0) === 0) {
        updated = await client.query(
          'UPDATE accounts SET soul_content = $2 WHERE id = $1',
          [accountId, content],
        );
      }
    }
    await client.query('COMMIT');
    return (updated.rowCount ?? 0) > 0;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    const code = (error as { code?: string }).code;
    if (code === '40001' || code === '40P01') return false;
    throw error;
  } finally {
    client.release(discardClient);
  }
}
