import type { ChatSession, NewMessage } from '#shared/types';
import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';
import {
  beginBulkMemoryRemoval,
  ensureOwnerMemoryScope,
  lockMemoryRoot,
  reconcileRemovedMemorySources,
} from '#modules/memory/repository';
import {
  DEFAULT_OWNED_CHAT_SESSION_TITLE,
  buildChatSessionTitleFromQuestion,
} from '#shared/chat-session-title-policy';
import { messageVersionJoin } from './chart-repository.js';

export const messageProjection = `SELECT m.id,m.session_id,m.session_sequence,m.user_id,m.role,m.content,m.timestamp,m.metadata,m.chart_version_id,
  CASE WHEN chart.entry IS NULL THEN m.artifacts ELSE m.artifacts || jsonb_build_array(chart.entry) END AS artifacts
  FROM messages m ${messageVersionJoin}`;
export async function storeMessage(
  msg: NewMessage,
  db: DbQueryable = getDbPool(),
) {
  const {
    rows: [row],
  } = await db.query(
    `INSERT INTO messages(id,user_id,session_id,role,content,timestamp,metadata,chart_version_id,artifacts)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING session_sequence`,
    [
      msg.id,
      msg.user_id,
      msg.session_id,
      msg.role,
      msg.content,
      msg.timestamp,
      msg.metadata ?? null,
      msg.chart_version_id ?? null,
      JSON.stringify(msg.artifacts ?? []),
    ],
  );
  msg.session_sequence = row.session_sequence;
}

export async function getRecentMessages(
  userId: string,
  sessionId: string,
  limit: number,
  before?: string,
  beforeId?: string,
) {
  const { rows } = await getDbPool().query<NewMessage>(
    `${messageProjection}
   WHERE m.user_id=$1 AND m.session_id=$2 AND m.deleted_at IS NULL
   AND CASE WHEN $3::text IS NOT NULL THEN m.session_sequence < (
     SELECT anchor.session_sequence FROM messages anchor WHERE anchor.id=$3 AND anchor.user_id=$1 AND anchor.session_id=$2)
     ELSE $4::timestamptz IS NULL OR m.timestamp<$4 END
   ORDER BY m.session_sequence DESC LIMIT $5`,
    [userId, sessionId, beforeId ?? null, before ?? null, limit],
  );
  return rows;
}
export async function getSessionMessagesForAdmin(sessionId: string) {
  return (
    await getDbPool().query<NewMessage>(
      `${messageProjection}
   WHERE m.session_id=$1 AND m.deleted_at IS NULL ORDER BY m.session_sequence`,
      [sessionId],
    )
  ).rows;
}
export async function getSessionMessageById(
  userId: string,
  sessionId: string,
  id: string,
  db: DbQueryable = getDbPool(),
) {
  return (
    await db.query<NewMessage>(
      `${messageProjection}
   WHERE m.user_id=$1 AND m.session_id=$2 AND m.id=$3 AND m.deleted_at IS NULL`,
      [userId, sessionId, id],
    )
  ).rows[0];
}

export async function createChatSession(
  session: {
    id: string;
    userId: string;
    title: string;
    temporary?: boolean;
    reuse?: boolean;
  },
  db: DbQueryable = getDbPool(),
) {
  const { rows } = await db.query<ChatSession>(
    `INSERT INTO chat_sessions(id,user_id,title,temporary) VALUES($1,$2,$3,$4)
    ${session.reuse ? 'ON CONFLICT (id) DO UPDATE SET id=EXCLUDED.id WHERE chat_sessions.user_id=EXCLUDED.user_id AND chat_sessions.deleted_at IS NULL AND chat_sessions.temporary=EXCLUDED.temporary' : ''} RETURNING *`,
    [session.id, session.userId, session.title, session.temporary ?? false],
  );
  return rows[0];
}

const sessions = `SELECT s.*,EXISTS (SELECT 1 FROM chat_shares l WHERE l.session_id=s.id AND l.expires_at>now()) AS share_active FROM chat_sessions s`;
export async function getChatSessionsByUserId(userId: string, limit = 500) {
  return (
    await getDbPool().query<ChatSession>(
      `${sessions} WHERE s.user_id=$1 AND s.deleted_at IS NULL ORDER BY s.updated_at DESC,s.id DESC LIMIT $2`,
      [userId, limit],
    )
  ).rows;
}
export async function getArchivedChatSessionsByUserId(
  userId: string,
  limit = 500,
) {
  return (
    await getDbPool().query<ChatSession>(
      `${sessions} WHERE s.user_id=$1 AND s.deleted_at IS NOT NULL ORDER BY s.deleted_at DESC,s.id DESC LIMIT $2`,
      [userId, limit],
    )
  ).rows;
}
export async function getChatSession(
  id: string,
  db: DbQueryable = getDbPool(),
): Promise<ChatSession | undefined> {
  return (
    await db.query<ChatSession>(
      `${sessions} WHERE s.id=$1 AND s.deleted_at IS NULL`,
      [id],
    )
  ).rows[0];
}
export async function getChatSessionByIdForAdmin(
  id: string,
): Promise<ChatSession | undefined> {
  return (
    await getDbPool().query<ChatSession>(`${sessions} WHERE s.id=$1`, [id])
  ).rows[0];
}
export async function updateChatSessionTitle(
  userId: string,
  id: string,
  title: string,
) {
  await getDbPool().query(
    'UPDATE chat_sessions SET title=$3,updated_at=now() WHERE id=$2 AND user_id=$1 AND deleted_at IS NULL',
    [userId, id, title],
  );
}
export async function initializeChatSessionTitleFromQuestion(
  message: NewMessage,
  db: DbQueryable,
) {
  const title = buildChatSessionTitleFromQuestion(message.content);
  if (
    !title ||
    message.role !== 'user' ||
    (message.metadata as { kind?: string })?.kind === 'board_request'
  )
    return;
  await db.query(
    `UPDATE chat_sessions s SET title=$3,updated_at=now() WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL
   AND (btrim(title) IN ('','新对话',$4) OR EXISTS(
     SELECT 1 FROM messages b WHERE b.session_id=s.id AND b.metadata->>'kind'='board_request' AND b.content=s.title))
   AND NOT EXISTS(SELECT 1 FROM messages m WHERE m.session_id=s.id AND m.role='user'
     AND m.deleted_at IS NULL AND m.metadata->>'kind' IS DISTINCT FROM 'board_request')`,
    [
      message.session_id,
      message.user_id,
      title,
      DEFAULT_OWNED_CHAT_SESSION_TITLE,
    ],
  );
}
export async function touchChatSession(
  id: string,
  db: DbQueryable = getDbPool(),
) {
  await db.query(
    'UPDATE chat_sessions SET updated_at=clock_timestamp() WHERE id=$1',
    [id],
  );
}
export async function archiveChatSession(userId: string, id: string) {
  return transaction(async (db) => {
    await db.query(
      'SELECT id FROM chat_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [id, userId],
    );
    const result = await db.query(
      `UPDATE chat_sessions SET deleted_at=now() WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL
   AND NOT EXISTS(SELECT 1 FROM turns WHERE session_id=$1 AND state<>'completed')`,
      [id, userId],
    );
    if (result.rowCount)
      await db.query(
        'DELETE FROM chat_shares WHERE session_id=$1 AND owner_id=$2',
        [id, userId],
      );
    return !!result.rowCount;
  });
}
export async function restoreArchivedChatSession({
  userId,
  sessionId,
}: {
  userId: string;
  sessionId: string;
}) {
  return (
    await getDbPool().query<ChatSession>(
      `UPDATE chat_sessions SET deleted_at=NULL,updated_at=now() WHERE id=$1 AND user_id=$2 AND deleted_at IS NOT NULL RETURNING *`,
      [sessionId, userId],
    )
  ).rows[0];
}
export async function resetUserMessages(userId: string) {
  return transaction((db) => resetMessagesInTransaction(db, userId));
}
export async function resetMessagesInTransaction(
  db: import('pg').PoolClient,
  userId: string,
) {
  await db.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
  const root = await ensureOwnerMemoryScope(userId, db);
  await lockMemoryRoot(root.owner_user_id, db);
  await beginBulkMemoryRemoval(db);
  await db.query(
    'UPDATE chat_sessions SET memory_context_generation=memory_context_generation+1 WHERE user_id=$1',
    [userId],
  );
  await db.query(
    "UPDATE turns SET cancel_requested_at=coalesce(cancel_requested_at,clock_timestamp()) WHERE owner_user_id=$1 AND state IN ('running','queued')",
    [userId],
  );
  await db.query(
    'UPDATE messages SET deleted_at=clock_timestamp() WHERE user_id=$1 AND deleted_at IS NULL',
    [userId],
  );
  await db.query('DELETE FROM chat_shares WHERE owner_id=$1', [userId]);
  await db.query('DELETE FROM reading_matters WHERE owner_id=$1', [userId]);
  await reconcileRemovedMemorySources(db, [userId]);
}
