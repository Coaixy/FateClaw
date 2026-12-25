import { createHash, randomUUID } from 'node:crypto';
import type { ChatSessionSendResponseDto } from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import type { NormalizedChatSessionMessageInput } from './pasted-board-input.js';

export function isSubmissionId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id)
  );
}

// This is a short reservation, not a transaction around a model call. Once
// admitted, the durable request is also proof of acceptance if HTTP was lost.
export async function submitTurnOnce(
  args: {
    userId: string;
    sessionId: string;
    submissionId: string;
    input: NormalizedChatSessionMessageInput;
  },
  send: (id: string) => Promise<ServiceResult<ChatSessionSendResponseDto>>,
): Promise<ServiceResult<ChatSessionSendResponseDto>> {
  const { userId, sessionId, submissionId, input } = args;
  if (!isSubmissionId(submissionId)) return fail(400, '无效的提交编号');
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const db = getDbPool();
  const requestId = 'aichat-' + randomUUID();
  const claim = await db.query(
    `INSERT INTO chat_submissions(user_id,submission_id,session_id,input_hash,request_id)
   SELECT $1,$2,id,$4,$5 FROM chat_sessions WHERE user_id=$1 AND id=$3 AND deleted_at IS NULL
   ON CONFLICT(user_id,submission_id) DO NOTHING`,
    [userId, submissionId, sessionId, hash, requestId],
  );
  if (!claim.rowCount) {
    const {
      rows: [stored],
    } = await db.query<{
      input_hash: string;
      session_id: string;
      request_id: string;
      received: boolean;
    }>(
      `SELECT c.input_hash,c.session_id,c.request_id,(c.accepted OR r.request_id IS NOT NULL) AS received
      FROM chat_submissions c JOIN chat_sessions s ON s.id=c.session_id AND s.user_id=c.user_id
      LEFT JOIN agent_requests r ON r.request_id=c.request_id AND r.owner_user_id=c.user_id AND r.session_id=c.session_id
      WHERE c.user_id=$1 AND c.submission_id=$2 AND s.deleted_at IS NULL`,
      [userId, submissionId],
    );
    if (!stored) return fail(404, '会话不存在');
    if (stored.input_hash !== hash || stored.session_id !== sessionId)
      return fail(409, '本次提交的内容或对话已改变');
    if (!stored.received) return fail(409, '提交状态尚未确认，请先同步对话');
    return ok({ accepted: true, text: '', request_id: stored.request_id });
  }
  const result = await send(requestId);
  if (result.ok) {
    await db.query(
      'UPDATE chat_submissions SET accepted=true WHERE user_id=$1 AND submission_id=$2',
      [userId, submissionId],
    );
  } else {
    // Retain ambiguous dispatches. Only a known pre-admission rejection may
    // release its key. An admitted turn always has a durable request.
    if (result.statusCode < 500)
      await db.query(
        `DELETE FROM chat_submissions c WHERE request_id=$1
     AND NOT EXISTS (SELECT 1 FROM agent_requests r WHERE r.request_id=c.request_id)`,
        [requestId],
      );
  }
  return result;
}
