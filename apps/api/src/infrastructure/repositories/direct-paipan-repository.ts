import type { PoolClient } from 'pg';

import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import type { ChatSession, NewMessage } from '#shared/types';
import {
  createChatSession,
  storeMessage,
  touchChatSession,
} from './chat-repository.js';
import { getClientProfile } from './client-profiles-repository.js';

export interface DirectPaipanMessages {
  requestMessage: NewMessage;
  resultMessage: NewMessage;
}

export interface StoredDirectPaipan extends DirectPaipanMessages {
  session: ChatSession;
}

export type DirectPaipanWriteResult =
  | { status: 'saved'; data: StoredDirectPaipan }
  | { status: 'missing' }
  | { status: 'forbidden' };

async function inDirectPaipanTransaction<T>(
  write: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await getDbPool().connect();
  let discardClient = false;
  try {
    await db.query('BEGIN');
    const result = await write(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    db.release(discardClient);
  }
}

export async function findDirectPaipanCommit(
  previewId: string,
  userId: string,
  db: DbQueryable = getDbPool(),
  destination?: string,
): Promise<DirectPaipanWriteResult | undefined> {
  const {
    rows: [receipt],
  } = await db.query<{
    user_id: string | null;
    appended: boolean;
    session: ChatSession | null;
    request_message: NewMessage | null;
    result_message: NewMessage | null;
  }>(
    `SELECT receipt.user_id, receipt.appended, row_to_json(session) AS session,
            row_to_json(request) AS request_message,
            row_to_json(result) AS result_message
     FROM direct_paipan_commits receipt
     LEFT JOIN LATERAL (
       SELECT id, account_id, user_id, title, client_id, model_pool_key,
              created_at, updated_at, deleted_at, share_token
       FROM chat_sessions
       WHERE id=receipt.session_id AND receipt.user_id=$2 AND user_id=$2
         AND deleted_at IS NULL
     ) session ON true
     LEFT JOIN messages request ON request.id=receipt.request_message_id
       AND request.account_id=session.account_id AND request.session_id=session.id
       AND request.user_id=session.user_id AND request.deleted_at IS NULL
     LEFT JOIN messages result ON result.id=receipt.result_message_id
       AND result.account_id=session.account_id AND result.session_id=session.id
       AND result.user_id=session.user_id AND result.deleted_at IS NULL
     WHERE receipt.preview_id=$1`,
    [previewId, userId],
  );
  if (!receipt) return undefined;
  if (!receipt.user_id) return { status: 'missing' };
  if (receipt.user_id !== userId) return { status: 'forbidden' };
  const {
    session,
    request_message: requestMessage,
    result_message: resultMessage,
  } = receipt;
  if (
    receipt.appended !== Boolean(destination) ||
    (destination && session?.id !== destination)
  )
    return { status: 'missing' };
  if (!session || !requestMessage || !resultMessage)
    return { status: 'missing' };
  return { status: 'saved', data: { session, requestMessage, resultMessage } };
}

async function saveBoardMessages(
  session: ChatSession,
  messages: DirectPaipanMessages,
  db: PoolClient,
): Promise<DirectPaipanWriteResult> {
  await storeMessage(messages.requestMessage, db);
  await storeMessage(messages.resultMessage, db);
  await touchChatSession(session.id, db);
  // Emit exactly the same authoritative message rows as a repeated preview commit.
  const {
    rows: [saved],
  } = await db.query<DirectPaipanMessages & { session: ChatSession }>(
    `SELECT row_to_json(q) AS "requestMessage",row_to_json(a) AS "resultMessage",row_to_json(c) AS session
   FROM messages q JOIN messages a ON a.session_id=q.session_id AND a.account_id=q.account_id
   JOIN chat_sessions c ON c.id=q.session_id AND c.account_id=q.account_id
   WHERE q.session_id=$1 AND q.id=$2 AND a.id=$3 AND q.account_id=$4`,
    [
      session.id,
      messages.requestMessage.id,
      messages.resultMessage.id,
      session.account_id,
    ],
  );
  if (!saved) throw new Error('原盘未成功保存');
  return { status: 'saved', data: saved };
}

export async function createDirectPaipanFromPreview(input: {
  previewId: string;
  session: Parameters<typeof createChatSession>[0];
  messages: DirectPaipanMessages;
}): Promise<DirectPaipanWriteResult> {
  return inDirectPaipanTransaction(async (db) => {
    const { previewId, session, messages } = input;
    // The unique receipt serializes concurrent submissions before the session is created.
    const claimed = await db.query(
      `INSERT INTO direct_paipan_commits
       (preview_id, user_id, session_id, request_message_id, result_message_id)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (preview_id) DO NOTHING`,
      [
        previewId,
        session.userId,
        session.id,
        messages.requestMessage.id,
        messages.resultMessage.id,
      ],
    );
    if (!claimed.rowCount) {
      return (
        (await findDirectPaipanCommit(previewId, session.userId, db)) ?? {
          status: 'missing',
        }
      );
    }

    const client = session.clientId
      ? await getClientProfile(session.clientId, session.userId, db)
      : undefined;
    const created = await createChatSession(
      { ...session, clientId: client?.id },
      db,
    );
    return saveBoardMessages(created, messages, db);
  });
}

export async function appendDirectPaipanToSession(input: {
  parentId?: string;
  previewId?: string;
  sessionId: string;
  userId: string;
  accountId: string;
  messages: DirectPaipanMessages;
}): Promise<DirectPaipanWriteResult> {
  return inDirectPaipanTransaction(async (db) => {
    // Account deletion locks the user before deleting its sessions and messages.
    const owner = await db.query(
      'SELECT id FROM users WHERE id=$1 FOR KEY SHARE',
      [input.userId],
    );
    if (!owner.rowCount) return { status: 'missing' };

    const {
      rows: [session],
    } = await db.query<ChatSession>(
      `SELECT * FROM chat_sessions WHERE id=$1 AND deleted_at IS NULL
       FOR NO KEY UPDATE`,
      [input.sessionId],
    );
    if (!session) return { status: 'missing' };
    if (
      session.user_id !== input.userId ||
      session.account_id !== input.accountId
    )
      return { status: 'forbidden' };
    if (input.parentId) {
      const parent = await db.query(
        `SELECT id FROM messages WHERE id=$1 AND session_id=$2 AND account_id=$3 AND (user_id=$4 OR user_id IS NULL) AND deleted_at IS NULL AND tool_context IS NOT NULL FOR SHARE`,
        [input.parentId, input.sessionId, input.accountId, input.userId],
      );
      if (!parent.rowCount) return { status: 'missing' };
    }
    if (input.previewId) {
      const claimed = await db.query(
        `INSERT INTO direct_paipan_commits
          (preview_id,user_id,session_id,request_message_id,result_message_id,appended)
         VALUES ($1,$2,$3,$4,$5,true) ON CONFLICT(preview_id) DO NOTHING`,
        [
          input.previewId,
          input.userId,
          input.sessionId,
          input.messages.requestMessage.id,
          input.messages.resultMessage.id,
        ],
      );
      if (!claimed.rowCount)
        return (
          (await findDirectPaipanCommit(
            input.previewId,
            input.userId,
            db,
            input.sessionId,
          )) ?? { status: 'missing' }
        );
    }
    return saveBoardMessages(session, input.messages, db);
  });
}
