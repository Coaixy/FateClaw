import { ChatSession, NewMessage } from '#shared/types';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import { logger } from '#infrastructure/logger';
import { getRedis } from '#infrastructure/redis';
import { getAccountsByUserId } from './accounts-repository.js';
import { InvalidAiChatPayloadError } from '#shared/ipc-errors';
import {
  buildChatSessionTitleFromQuestion,
  DEFAULT_OWNED_CHAT_SESSION_TITLE,
} from '#shared/chat-session-title-policy';
import {
  beginBulkMemoryRemoval,
  ensureOwnerMemoryScope,
  lockMemoryRoot,
  reconcileRemovedMemorySources,
} from '#modules/memory/repository';
import { mergePiSessionArchivePayload } from '#modules/chat/pi-session-files';

/** Redis 中每个账号保留的最大历史消息条数。 */
const HISTORY_REDIS_MAX = 500;

export async function storeMessage(
  msg: NewMessage,
  db: DbQueryable = getDbPool(),
): Promise<void> {
  // Archived sessions retain ownership so in-flight results can commit and settle.
  const result = await db.query(
    `INSERT INTO messages (id, account_id, user_id, sender, sender_name, content, timestamp, is_from_me, is_bot_message, tool_context, session_id, metadata)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
     WHERE $11::text IS NULL OR EXISTS (
       SELECT 1 FROM chat_sessions WHERE id=$11 AND account_id=$2
         AND ($3::text IS NULL OR user_id=$3))
     ON CONFLICT (id, account_id) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       sender = EXCLUDED.sender,
       sender_name = EXCLUDED.sender_name,
       content = EXCLUDED.content,
       timestamp = EXCLUDED.timestamp,
       is_from_me = EXCLUDED.is_from_me,
       is_bot_message = EXCLUDED.is_bot_message,
       tool_context = EXCLUDED.tool_context,
       session_id = EXCLUDED.session_id,
       metadata = EXCLUDED.metadata`,
    [
      msg.id,
      msg.account_id,
      msg.user_id ?? null,
      msg.sender,
      msg.sender_name,
      msg.content,
      msg.timestamp,
      msg.is_from_me ?? false,
      msg.is_bot_message ?? false,
      msg.tool_context ?? null,
      msg.session_id ?? null,
      msg.metadata ? JSON.stringify(msg.metadata) : null,
    ],
  );
  if (result.rowCount === 0)
    throw new InvalidAiChatPayloadError('Message session ownership mismatch');

  // AI 对话消息不同步到 Redis（Redis 仅用于微信 recall_history 工具）。
  if (msg.session_id) return;

  // Redis 写入失败不影响核心消息流程。
  try {
    const redis = getRedis();
    const key = `history:${msg.account_id}`;
    const entry = JSON.stringify({
      sender: msg.sender,
      sender_name: msg.sender_name,
      content: msg.content,
      timestamp: msg.timestamp,
      is_from_me: msg.is_from_me ?? false,
    });
    await redis.lpush(key, entry);
    await redis.ltrim(key, 0, HISTORY_REDIS_MAX - 1);
  } catch (err) {
    logger.warn({ err, accountId: msg.account_id }, '消息同步到 Redis 失败');
  }
}

/**
 * 向已存在消息的 metadata 合并补丁字段（jsonb 浅合并，已有键被补丁覆盖）。
 *
 * 用途：AI Chat 最终响应改为「先落库、再结算」后，结算产生的扣费金额
 * （actual_charge_coins / raw_charge_coins）需要在结算完成后回填到最终消息的
 * metadata，供 web 端历史展示。消息不存在时静默跳过（幂等）。
 *
 * @param id 消息 ID。
 * @param accountId 消息所属账号 ID（联合主键的一部分）。
 * @param patch 需要合并进 metadata 的键值。
 */
export async function mergeMessageMetadata(
  id: string,
  accountId: string,
  patch: Record<string, unknown>,
): Promise<void> {
  await getDbPool().query(
    `UPDATE messages
        SET metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb
      WHERE id = $1 AND account_id = $2`,
    [id, accountId, JSON.stringify(patch)],
  );
}

export async function getRecentMessages(
  accountId: string,
  limit: number = 50,
  before?: string,
  after?: string,
  sessionId?: string,
  beforeId?: string,
): Promise<NewMessage[]> {
  const conditions = ['account_id = $1', 'deleted_at IS NULL'];
  const params: unknown[] = [accountId, limit];

  if (sessionId) {
    params.push(sessionId);
    conditions.push(`session_id = $${params.length}`);
  } else {
    conditions.push('session_id IS NULL');
  }

  if (before) {
    params.push(before);
    if (beforeId) {
      params.push(beforeId);
      conditions.push(
        `(timestamp, id) < ($${params.length - 1}, $${params.length})`,
      );
    } else {
      conditions.push(`timestamp < $${params.length}`);
    }
  }
  if (after) {
    params.push(after);
    conditions.push(`timestamp > $${params.length}`);
  }

  const { rows } = await getDbPool().query(
    `SELECT * FROM messages
     WHERE ${conditions.join(' AND ')}
     ORDER BY timestamp DESC, id DESC LIMIT $2`,
    params,
  );
  return rows as NewMessage[];
}

export async function getSessionMessages(
  accountId: string,
  sessionId: string,
): Promise<NewMessage[]> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM messages
     WHERE account_id = $1
       AND session_id = $2
       AND deleted_at IS NULL
     ORDER BY timestamp ASC`,
    [accountId, sessionId],
  );
  return rows as NewMessage[];
}

/**
 * 管理员按 sessionId 读取一条会话的全部消息（不带 account 归属过滤）。
 *
 * @param sessionId chat_sessions.id。
 * @returns 该会话全部未删除消息，按时间升序（含 tool_context / metadata，与用户侧一致）。
 * @remarks 仅供后台 admin 查看会话详情用；一条会话消息量可能很大，调用方需注意性能。
 */
export async function getSessionMessagesForAdmin(
  sessionId: string,
): Promise<NewMessage[]> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM messages
     WHERE session_id = $1
       AND deleted_at IS NULL
     ORDER BY timestamp ASC`,
    [sessionId],
  );
  return rows as NewMessage[];
}

export async function getSessionMessageById(
  accountId: string,
  sessionId: string,
  messageId: string,
): Promise<NewMessage | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM messages
     WHERE account_id = $1
       AND session_id = $2
       AND id = $3
       AND deleted_at IS NULL
     LIMIT 1`,
    [accountId, sessionId, messageId],
  );
  return rows[0] as NewMessage | undefined;
}

export async function getSessionMessagesWithToolContext(
  accountId: string,
  sessionId: string,
): Promise<Array<Pick<NewMessage, 'id' | 'timestamp' | 'tool_context'>>> {
  const { rows } = await getDbPool().query(
    `SELECT id, timestamp, tool_context FROM messages
     WHERE account_id = $1
       AND session_id = $2
       AND tool_context IS NOT NULL
       AND deleted_at IS NULL
     ORDER BY timestamp DESC`,
    [accountId, sessionId],
  );
  return rows as Array<Pick<NewMessage, 'id' | 'timestamp' | 'tool_context'>>;
}

/**
 * 判断站内 AI Chat 会话是否已经产生过真实 AI 回复。
 *
 * @param accountId - 站内运行时账号键，通常为 web:{userId}。
 * @param sessionId - chat_sessions.id。
 * @returns 有最终助手回复时返回 true；仅有排盘预览消息时返回 false。
 */
export async function hasFinalAiChatSessionReply(
  accountId: string,
  sessionId: string,
  afterTimestamp?: string,
): Promise<boolean> {
  const { rows } = await getDbPool().query(
    `SELECT 1
     FROM messages
     WHERE account_id = $1
       AND session_id = $2
       ${afterTimestamp ? 'AND timestamp > $3::timestamptz' : ''}
       AND is_bot_message = true
       AND deleted_at IS NULL
       AND (
         metadata->>'kind' = 'final'
         OR id LIKE 'aichat-%_reply%'
       )
     LIMIT 1`,
    afterTimestamp
      ? [accountId, sessionId, afterTimestamp]
      : [accountId, sessionId],
  );
  return rows.length > 0;
}

export async function createChatSession(
  session: {
    creatorActorKey?: string;
    reuse?: boolean;
    modelPoolKey?: 'official' | 'benefit';
    id: string;
    accountId: string;
    userId: string;
    title: string;
    /** 关联的客户档案 id；不传则会话不绑定客户。 */
    clientId?: string;
  },
  db: DbQueryable = getDbPool(),
): Promise<ChatSession> {
  const { rows } = await db.query(
    `INSERT INTO chat_sessions (id, account_id, user_id, title, client_id,model_pool_key,created_actor_key,created_actor_title)
     VALUES ($1, $2, $3, $4, $5,$6,$7,$4)
     ${session.reuse ? 'ON CONFLICT (id) DO UPDATE SET id=EXCLUDED.id WHERE chat_sessions.user_id=EXCLUDED.user_id AND chat_sessions.deleted_at IS NULL' : ''}
     RETURNING *`,
    [
      session.id,
      session.accountId,
      session.userId,
      session.title,
      session.clientId ?? null,
      session.modelPoolKey ?? 'official',
      session.creatorActorKey ?? `user:${session.userId}`,
    ],
  );
  return rows[0] as ChatSession;
}

export async function getChatSessionsByUserId(
  userId: string,
  limit = 500,
  clientId?: string,
): Promise<ChatSession[]> {
  // 排除对外开放 API 自建的兜底会话（id 形如 openapi:<uuid>，仅为兜住 messages 表外键）：
  // 这类会话不属于站内聊天，不应出现在 Web 历史列表里。
  const conditions = [
    'user_id = $1',
    'deleted_at IS NULL',
    "id NOT LIKE 'openapi:%'",
  ];
  const params: unknown[] = [userId, Math.min(Math.max(limit, 1), 500)];

  // 传入 clientId 时只返回该客户名下的会话（客户档案详情页用）。
  if (clientId) {
    params.push(clientId);
    conditions.push(`client_id = $${params.length}`);
  }

  const { rows } = await getDbPool().query(
    `SELECT * FROM chat_sessions
     WHERE ${conditions.join(' AND ')}
     ORDER BY updated_at DESC
     LIMIT $2`,
    params,
  );
  return rows as ChatSession[];
}

export async function getArchivedChatSessionsByUserId(
  userId: string,
  limit = 500,
): Promise<ChatSession[]> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM chat_sessions
     WHERE user_id = $1
       AND deleted_at IS NOT NULL
       AND id NOT LIKE 'openapi:%'
     ORDER BY deleted_at DESC, id DESC
     LIMIT $2`,
    [userId, Math.min(Math.max(limit, 1), 500)],
  );
  return rows as ChatSession[];
}

/**
 * 读取某客户名下的全部会话（含活跃与已归档），用于客户档案历史视图。
 *
 * @param userId 会话归属用户 ID（owner 隔离）。
 * @param clientId 客户档案 ID。
 * @param limit 返回数量上限。
 * @returns 按更新时间倒序的会话列表；已归档会话的 deleted_at 非空。
 */
export async function getChatSessionsByClientId(
  userId: string,
  clientId: string,
  limit = 200,
): Promise<ChatSession[]> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM chat_sessions
     WHERE user_id = $1 AND client_id = $2
     ORDER BY updated_at DESC
     LIMIT $3`,
    [userId, clientId, Math.min(Math.max(limit, 1), 500)],
  );
  return rows as ChatSession[];
}

export async function getChatSession(
  id: string,
): Promise<ChatSession | undefined> {
  const { rows } = await getDbPool().query(
    'SELECT * FROM chat_sessions WHERE id = $1 AND deleted_at IS NULL',
    [id],
  );
  return rows[0] as ChatSession | undefined;
}

/**
 * 管理员按 id 读取任意会话（不过滤 deleted_at，可见已归档）。
 *
 * @param id chat_sessions.id。
 * @returns 会话行；不存在时返回 undefined。
 * @remarks 仅供后台 admin 查看会话详情用，无 user 归属过滤、不过滤归档态。
 */
export async function getChatSessionByIdForAdmin(
  id: string,
): Promise<ChatSession | undefined> {
  const { rows } = await getDbPool().query(
    'SELECT * FROM chat_sessions WHERE id = $1',
    [id],
  );
  return rows[0] as ChatSession | undefined;
}

export async function updateChatSessionTitle(
  id: string,
  title: string,
): Promise<void> {
  await getDbPool().query(
    `UPDATE chat_sessions SET title = $2, updated_at = NOW() WHERE id = $1`,
    [id, title],
  );
}

export async function initializeChatSessionTitleFromQuestion(
  message: NewMessage,
  db: DbQueryable,
): Promise<void> {
  const metadata = message.metadata as { kind?: unknown } | null | undefined;
  if (
    !message.session_id ||
    message.session_id.startsWith('openapi:') ||
    !message.user_id ||
    message.account_id !== `web:${message.user_id}` ||
    message.is_from_me ||
    message.is_bot_message ||
    metadata?.kind === 'board_request' ||
    !message.content
  )
    return;
  const title = buildChatSessionTitleFromQuestion(message.content);
  if (!title) return;

  // Check defaults and prior questions in the write so a concurrent custom rename wins.
  await db.query(
    `UPDATE chat_sessions AS session SET title=$4, updated_at=NOW()
     WHERE session.id=$1 AND session.account_id=$2 AND session.user_id=$3
       AND session.deleted_at IS NULL
       AND (
         COALESCE(BTRIM(session.title), '') IN ('', '新对话', $5, '微信对话')
         OR EXISTS (
           SELECT 1 FROM messages AS board
           WHERE board.account_id=session.account_id AND board.session_id=session.id
             AND board.metadata->>'kind'='board_request'
             AND board.metadata->>'workflow'='direct_paipan'
             AND board.content=session.title
         )
       )
       AND NOT EXISTS (
         SELECT 1 FROM messages AS question
         WHERE question.account_id=session.account_id AND question.session_id=session.id
           AND COALESCE(question.is_from_me, false)=false
           AND COALESCE(question.is_bot_message, false)=false
           AND COALESCE(question.metadata->>'kind', '')<>'board_request'
       )`,
    [
      message.session_id,
      message.account_id,
      message.user_id,
      title,
      DEFAULT_OWNED_CHAT_SESSION_TITLE,
    ],
  );
}

export async function touchChatSession(
  id: string,
  db: DbQueryable = getDbPool(),
): Promise<void> {
  await db.query(`UPDATE chat_sessions SET updated_at = NOW() WHERE id = $1`, [
    id,
  ]);
}

/**
 * 归档单个 AI Chat 会话。
 *
 * @param id chat_sessions.id。
 * @returns 无返回值。
 *
 * 注意：这里保留 deleted_at 作为数据库字段名，是为了复用现有软删除 schema；
 * 产品语义上它代表用户主动归档。
 */
export async function archiveChatSession(id: string): Promise<void> {
  await getDbPool().query(
    `UPDATE chat_sessions
     SET deleted_at = NOW(), share_token = NULL
     WHERE id = $1`,
    [id],
  );
}

/**
 * 恢复当前用户拥有的已归档 AI Chat 会话。
 *
 * @param input.userId 会话归属用户 ID。
 * @param input.sessionId chat_sessions.id。
 * @returns The owned session, or undefined if missing or owned by another user.
 * @remarks Repeated restores preserve the active session's update time.
 */
export async function restoreArchivedChatSession(input: {
  userId: string;
  sessionId: string;
}): Promise<ChatSession | undefined> {
  const { rows } = await getDbPool().query(
    `UPDATE chat_sessions
     SET deleted_at = NULL,
         updated_at = CASE WHEN deleted_at IS NOT NULL THEN NOW() ELSE updated_at END
     WHERE id = $1
       AND user_id = $2
     RETURNING *`,
    [input.sessionId, input.userId],
  );
  return rows[0] as ChatSession | undefined;
}

/** Pi session 归档状态，payload 保存可回写本地 jsonl/path 的原始内容。 */
export interface ChatSessionPiSessionArchiveRow {
  id: string;
  pi_session_archived_at: string | null;
  pi_session_archive_reason: string | null;
  pi_session_archive_payload: unknown;
  pi_session_archive_restored_at: string | null;
}

/**
 * 标记会话的 Pi session 已归档到数据库。
 *
 * @param input.sessionId - chat_sessions.id。
 * @param input.reason - 归档原因，用于后台区分软删除和超期清理。
 * @param input.payload - 可回写本地 jsonl/path 的归档 JSON。
 * @returns 是否实际更新到一行会话。
 */
export async function markChatSessionPiSessionArchived(input: {
  sessionId: string;
  reason: 'soft_deleted' | 'inactive';
  payload: unknown;
}): Promise<boolean> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{
      pi_session_archive_payload: unknown;
    }>(
      'SELECT pi_session_archive_payload FROM chat_sessions WHERE id=$1 FOR UPDATE',
      [input.sessionId],
    );
    const payload = mergePiSessionArchivePayload(
      input.sessionId,
      rows[0]?.pi_session_archive_payload,
      input.payload,
    );
    const { rowCount } = await client.query(
      `UPDATE chat_sessions
     SET pi_session_archived_at = NOW(),
         pi_session_archive_reason = $2,
         pi_session_archive_payload = $3::jsonb,
         pi_session_archive_restored_at = NULL
     WHERE id = $1`,
      [input.sessionId, input.reason, JSON.stringify(payload)],
    );
    await client.query('COMMIT');
    return (rowCount ?? 0) > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * 读取会话的 Pi session 数据库归档。
 *
 * @param sessionId - chat_sessions.id。
 * @returns 包含可回写 payload 的归档行；不存在或无 payload 时返回 undefined。
 *
 * 注意：历史数据或人工修复可能只补了 pi_session_archive_payload，
 * 没有同步 pi_session_archived_at。恢复判断只依赖 payload 是否可回写，
 * 因此这里不能用 archived_at 作为硬条件。
 */
export async function getChatSessionPiSessionArchive(
  sessionId: string,
): Promise<ChatSessionPiSessionArchiveRow | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT id,
            pi_session_archived_at,
            pi_session_archive_reason,
            pi_session_archive_payload,
            pi_session_archive_restored_at
	     FROM chat_sessions
	     WHERE id = $1
	       AND pi_session_archive_payload IS NOT NULL`,
    [sessionId],
  );
  return rows[0] as ChatSessionPiSessionArchiveRow | undefined;
}

/**
 * 标记数据库归档已回写成本地 Pi session 文件。
 *
 * @param sessionId - chat_sessions.id。
 */
export async function markChatSessionPiSessionArchiveRestored(
  sessionId: string,
): Promise<void> {
  await getDbPool().query(
    `UPDATE chat_sessions
     SET pi_session_archive_restored_at = NOW()
     WHERE id = $1`,
    [sessionId],
  );
}

/**
 * 为当前用户拥有的会话生成或复用分享令牌。
 *
 * @param input.userId - 会话归属用户。
 * @param input.sessionId - chat_sessions.id。
 * @param input.shareToken - 首次分享时写入的随机令牌。
 * @returns 更新后的会话；无权限或会话不存在时返回 undefined。
 */
export async function shareOwnedChatSession(input: {
  userId: string;
  sessionId: string;
  shareToken: string;
}): Promise<ChatSession | undefined> {
  const { rows } = await getDbPool().query(
    `UPDATE chat_sessions
     SET share_token = COALESCE(share_token, $3),
         share_created_at = COALESCE(share_created_at, NOW())
     WHERE id = $1
       AND user_id = $2
       AND deleted_at IS NULL
     RETURNING *`,
    [input.sessionId, input.userId, input.shareToken],
  );
  return rows[0] as ChatSession | undefined;
}

/**
 * 通过分享令牌读取公开只读会话。
 *
 * @param token - 分享令牌。
 * @returns 未删除的分享会话；令牌无效时返回 undefined。
 */
export async function getSharedChatSessionByToken(
  token: string,
): Promise<ChatSession | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM chat_sessions
     WHERE share_token = $1
       AND deleted_at IS NULL
     LIMIT 1`,
    [token],
  );
  return rows[0] as ChatSession | undefined;
}

export async function resetUserMessages(userId: string): Promise<string[]> {
  const now = new Date().toISOString();
  const userAccounts = await getAccountsByUserId(userId);
  const accountIds = Array.from(
    new Set([...userAccounts.map((a) => a.id), `web:${userId}`]),
  );

  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const root = await ensureOwnerMemoryScope(userId, client);
    await lockMemoryRoot(root.id, client);
    await beginBulkMemoryRemoval(client);
    await client.query(
      `UPDATE messages
       SET deleted_at = $1
       WHERE deleted_at IS NULL
         AND (
           user_id = $2
           OR account_id = ANY($3::text[])
         )`,
      [now, userId, accountIds],
    );
    await reconcileRemovedMemorySources(client, [userId]);
    await client.query(
      'UPDATE chat_sessions SET memory_context_generation=memory_context_generation+1 WHERE user_id=$1',
      [userId],
    );
    await client.query(
      "UPDATE agent_requests SET cancel_requested_at=COALESCE(cancel_requested_at,clock_timestamp()) WHERE owner_user_id=$1 AND state IN ('queued','dispatched','running')",
      [userId],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return accountIds;
}
