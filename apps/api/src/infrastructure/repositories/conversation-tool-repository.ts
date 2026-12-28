import type { PoolClient } from 'pg';
import { transaction } from '#infrastructure/transaction';

export class InactiveConversationRequestError extends Error {
  constructor() {
    super('工具请求已结束、已取消，或不属于当前会话');
  }
}
export interface ConversationRequestOwner {
  userId: string;
  sessionId: string;
  temporary: boolean;
  charts: string[];
}

export function withActiveConversationRequest<T>(
  identity: { requestId: string; executionId: string; epoch: number },
  run: (owner: ConversationRequestOwner, db: PoolClient) => Promise<T>,
): Promise<T> {
  return transaction(async (db) => {
    const keys = [identity.requestId, identity.executionId, identity.epoch];
    const active = `r.request_id=$1 AND r.execution_id=$2 AND r.execution_epoch=$3 AND r.state='running'
     AND r.lease_until>clock_timestamp() AND r.deadline_at>clock_timestamp() AND r.cancel_requested_at IS NULL`;
    const {
      rows: [owner],
    } = await db.query<ConversationRequestOwner>(
      `SELECT r.owner_user_id AS "userId",r.session_id AS "sessionId",s.temporary,
     coalesce(r.input->'capabilities'->'charts','[]'::jsonb) AS charts
     FROM turns r JOIN chat_sessions s ON s.id=r.session_id AND s.user_id=r.owner_user_id
     WHERE ${active} AND s.deleted_at IS NULL AND s.memory_context_generation=(r.memory_scope->>'contextGeneration')::int
     FOR NO KEY UPDATE OF s,r`,
      keys,
    );
    if (!owner) throw new InactiveConversationRequestError();
    const result = await run(owner, db);
    if (
      !(await db.query(`SELECT 1 FROM turns r WHERE ${active}`, keys)).rowCount
    )
      throw new InactiveConversationRequestError();
    return result;
  });
}
