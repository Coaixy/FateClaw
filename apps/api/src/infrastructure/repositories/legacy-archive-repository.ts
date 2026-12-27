// Offline migration and archive repair only. Never imported by the running API.
import { getDbPool } from '#infrastructure/db-pool';
import { mergePiSessionArchivePayload } from '#modules/chat/pi-session-files';
/** 管理后台清理 Pi session 文件时使用的会话候选行。 */
export interface AdminChatSessionPiCleanupCandidate {
  memory_context_generation?: number;
  id: string;
  account_id: string;
  updated_at: string;
  deleted_at: string | null;
  pi_session_archived_at: string | null;
}

export interface AdminChatSessionPiArchiveState {
  id: string;
  pi_session_archived_at: string | null;
  has_pi_session_archive_payload: boolean;
}

/**
 * 查询需要清理 Pi session 文件的网页会话。
 *
 * @param opts - 清理条件；softDeleted 为 true 时包含软删除会话，inactiveBefore 为未活跃截止时间。
 * @returns 最多 limit 条候选会话。
 */
export async function getChatSessionPiCleanupCandidates(opts: {
  softDeleted?: boolean;
  inactiveBefore?: string;
  limit?: number;
  cursor?: string;
}): Promise<AdminChatSessionPiCleanupCandidate[]> {
  const limit = Math.min(Math.max(opts.limit ?? 1000, 1), 5000);
  if (opts.softDeleted) {
    const params: unknown[] = [];
    let paramIdx = 1;
    if (opts.cursor) params.push(opts.cursor);
    params.push(limit);
    const { rows } = await getDbPool().query(
      `SELECT id, account_id, updated_at, deleted_at, pi_session_archived_at,memory_context_generation
       FROM chat_sessions s
       WHERE deleted_at IS NOT NULL
         ${opts.cursor ? `AND id > $${paramIdx++}` : ''}
         AND (
           pi_session_archived_at IS NULL
           OR pi_session_archive_payload IS NOT NULL
         )
         AND NOT EXISTS (
           SELECT 1
           FROM user_memberships m
           WHERE m.user_id = s.user_id
             AND m.status = 'active'
             AND m.current_period_end > NOW()
         )
       ORDER BY id ASC
       LIMIT $${paramIdx}`,
      params,
    );
    return rows as AdminChatSessionPiCleanupCandidate[];
  }

  if (!opts.inactiveBefore) {
    return [];
  }

  const params: unknown[] = [opts.inactiveBefore];
  let paramIdx = 2;
  if (opts.cursor) {
    params.push(opts.cursor);
    paramIdx += 1;
  }
  params.push(limit);

  const { rows } = await getDbPool().query(
    `SELECT id, account_id, updated_at, deleted_at, pi_session_archived_at,memory_context_generation
     FROM chat_sessions s
     WHERE deleted_at IS NULL
       AND updated_at < $1
       ${opts.cursor ? `AND id > $${paramIdx - 1}` : ''}
       AND (
         pi_session_archived_at IS NULL
         OR pi_session_archive_payload IS NOT NULL
       )
       AND NOT EXISTS (
         SELECT 1
         FROM user_memberships m
         WHERE m.user_id = s.user_id
           AND m.status = 'active'
         AND m.current_period_end > NOW()
     )
     ORDER BY updated_at ASC, id ASC
     LIMIT $${paramIdx}`,
    params,
  );

  return rows as AdminChatSessionPiCleanupCandidate[];
}

/**
 * 批量读取 chat session 的 Pi session 归档状态。
 *
 * @param sessionIds - 从文件名中保守解析出的 chat session id。
 * @returns 已存在 session 的归档状态；不存在的 id 不返回。
 */
export async function getChatSessionPiArchiveStates(
  sessionIds: string[],
): Promise<AdminChatSessionPiArchiveState[]> {
  const ids = [...new Set(sessionIds.filter((id) => id.trim()))];
  if (ids.length === 0) {
    return [];
  }

  const { rows } = await getDbPool().query(
    `SELECT id,
            pi_session_archived_at,
            pi_session_archive_payload IS NOT NULL AS has_pi_session_archive_payload
     FROM chat_sessions
     WHERE id = ANY($1::text[])`,
    [ids],
  );
  return rows as AdminChatSessionPiArchiveState[];
}

/** 管理后台增量清理 Pi session 时保存的扫描水位。 */
export interface AdminPiSessionCleanupCursorRow {
  mode: 'soft_deleted' | 'inactive';
  cursor_session_id: string | null;
  scanned_sessions: number;
  updated_at: string;
}

/**
 * 读取 Pi session 清理扫描水位。
 *
 * @param mode - 清理模式。
 * @returns 当前水位；首次运行时返回 undefined。
 */
export async function getPiSessionCleanupCursor(
  mode: 'soft_deleted' | 'inactive',
): Promise<AdminPiSessionCleanupCursorRow | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT mode, cursor_session_id, scanned_sessions, updated_at
     FROM pi_session_cleanup_cursors
     WHERE mode = $1`,
    [mode],
  );
  return rows[0] as AdminPiSessionCleanupCursorRow | undefined;
}

/**
 * 更新 Pi session 清理扫描水位。
 *
 * @param input.mode - 清理模式。
 * @param input.cursorSessionId - 本批扫描的最后一个 session id。
 * @param input.scannedSessions - 本批扫描数量。
 */
export async function upsertPiSessionCleanupCursor(input: {
  mode: 'soft_deleted' | 'inactive';
  cursorSessionId: string;
  scannedSessions: number;
}): Promise<void> {
  await getDbPool().query(
    `INSERT INTO pi_session_cleanup_cursors (
       mode, cursor_session_id, scanned_sessions, updated_at
     )
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (mode) DO UPDATE SET
       cursor_session_id = EXCLUDED.cursor_session_id,
       scanned_sessions =
         pi_session_cleanup_cursors.scanned_sessions + EXCLUDED.scanned_sessions,
       updated_at = NOW()`,
    [input.mode, input.cursorSessionId, input.scannedSessions],
  );
}

/**
 * 重置 Pi session 清理扫描水位。
 *
 * @param mode - 清理模式。
 */
export async function resetPiSessionCleanupCursor(
  mode: 'soft_deleted' | 'inactive',
): Promise<void> {
  await getDbPool().query(
    `INSERT INTO pi_session_cleanup_cursors (
       mode, cursor_session_id, scanned_sessions, updated_at
     )
     VALUES ($1, NULL, 0, NOW())
     ON CONFLICT (mode) DO UPDATE SET
       cursor_session_id = NULL,
       scanned_sessions = 0,
       updated_at = NOW()`,
    [mode],
  );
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
