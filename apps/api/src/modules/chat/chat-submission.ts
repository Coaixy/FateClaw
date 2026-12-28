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

export async function submitTurnOnce(
  args: {
    userId: string;
    sessionId: string;
    submissionId: string;
    input: NormalizedChatSessionMessageInput;
  },
  send: (
    id: string,
    key: { id: string; hash: string },
  ) => Promise<ServiceResult<ChatSessionSendResponseDto>>,
): Promise<ServiceResult<ChatSessionSendResponseDto>> {
  const { userId, sessionId, submissionId, input } = args;
  if (!isSubmissionId(submissionId)) return fail(400, '无效的提交编号');
  const hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const lookup = async () => {
    const {
      rows: [stored],
    } = await getDbPool().query<{
      input_hash: string | null;
      session_id: string;
      request_id: string;
    }>(
      `SELECT c.input_hash,c.session_id,c.request_id
    FROM chat_sessions s LEFT JOIN turns c ON c.owner_user_id=s.user_id AND c.submission_id=$2
    WHERE s.user_id=$1 AND s.id=$3 AND s.deleted_at IS NULL`,
      [userId, submissionId, sessionId],
    );
    if (!stored) return fail(404, '会话不存在');
    if (stored.input_hash === null) return;
    if (stored.input_hash !== hash || stored.session_id !== sessionId)
      return fail(409, '本次提交的内容或对话已改变');
    return ok({
      accepted: true as const,
      text: '',
      request_id: stored.request_id,
    });
  };
  const prior = await lookup();
  if (prior) return prior;
  const result = await send('aichat-' + randomUUID(), {
    id: submissionId,
    hash,
  });
  return result.ok ? result : ((await lookup()) ?? result);
}
