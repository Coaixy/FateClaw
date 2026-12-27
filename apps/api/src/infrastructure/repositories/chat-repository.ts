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

const HISTORY_REDIS_MAX = 500;

export async function storeMessage(
  msg: NewMessage,
  db: DbQueryable = getDbPool(),
): Promise<void> {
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

  if (msg.session_id) return;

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
    if (beforeId && sessionId) {
      params.push(beforeId);
      conditions.push(`(session_sequence < (SELECT anchor.session_sequence FROM messages anchor
        WHERE anchor.account_id=$1 AND anchor.session_id=$3 AND anchor.id=$${params.length}))`);
    } else if (beforeId) {
      params.push(before);
      params.push(beforeId);
      conditions.push(
        `(timestamp, id) < ($${params.length - 1}, $${params.length})`,
      );
    } else {
      params.push(before);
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
     ORDER BY ${sessionId ? 'session_sequence DESC' : 'timestamp DESC, id DESC'} LIMIT $2`,
    params,
  );
  return rows as NewMessage[];
}

export async function getSessionMessages(
  accountId: string,
  sessionId: string,
  through?: string,
): Promise<NewMessage[]> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM messages
     WHERE account_id = $1
       AND session_id = $2
       AND deleted_at IS NULL AND ($3::bigint IS NULL OR session_sequence<=$3)
     ORDER BY session_sequence ASC`,
    [accountId, sessionId, through ?? null],
  );
  return rows as NewMessage[];
}

export async function getSessionMessagesForAdmin(
  sessionId: string,
): Promise<NewMessage[]> {
  const { rows } = await getDbPool().query(
    `SELECT * FROM messages
     WHERE session_id = $1
       AND deleted_at IS NULL
     ORDER BY session_sequence ASC`,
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

export async function createChatSession(
  session: {
    creatorActorKey?: string;
    reuse?: boolean;
    modelPoolKey?: 'official' | 'benefit';
    id: string;
    accountId: string;
    userId: string;
    title: string;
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
  const conditions = [
    'user_id = $1',
    'deleted_at IS NULL',
    "id NOT LIKE 'openapi:%'",
  ];
  const params: unknown[] = [userId, Math.min(Math.max(limit, 1), 500)];

  if (clientId) {
    params.push(clientId);
    conditions.push(`client_id = $${params.length}`);
  }

  const { rows } = await getDbPool().query(
    `SELECT s.*, EXISTS (SELECT 1 FROM chat_shares l WHERE l.session_id=s.id AND l.owner_id=s.user_id AND l.expires_at>now()) AS share_active FROM chat_sessions s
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

export async function archiveChatSession(id: string): Promise<boolean> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM chat_sessions WHERE id=$1 FOR UPDATE', [
      id,
    ]);
    const result = await client.query(
      `UPDATE chat_sessions SET deleted_at=NOW(),share_token=NULL
   WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM agent_requests WHERE session_id=$1 AND engine='shared' AND state IN ('queued','running','dispatched','result_ready'))`,
      [id],
    );
    await client.query('COMMIT');
    return Boolean(result.rowCount);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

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
      'UPDATE chat_sessions SET memory_context_generation=memory_context_generation+1, share_token=NULL WHERE user_id=$1',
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
