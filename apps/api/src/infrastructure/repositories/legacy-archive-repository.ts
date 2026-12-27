import { getDbPool } from '#infrastructure/db-pool';
import { mergePiSessionArchivePayload } from '#modules/chat/pi-session-files';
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

export interface AdminPiSessionCleanupCursorRow {
  mode: 'soft_deleted' | 'inactive';
  cursor_session_id: string | null;
  scanned_sessions: number;
  updated_at: string;
}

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

export interface ChatSessionPiSessionArchiveRow {
  id: string;
  pi_session_archived_at: string | null;
  pi_session_archive_reason: string | null;
  pi_session_archive_payload: unknown;
  pi_session_archive_restored_at: string | null;
}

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
