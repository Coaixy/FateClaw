import { projectQuestionStatus } from '#modules/chat/question-status';
import {
  hasToolMarkup,
  type ChatSessionStreamEvent,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { getRedis } from '#infrastructure/redis';
import { decodeRuntimeIpc, encodeRuntimeIpc } from '#runtime/ipc-security';
import { toMessageDto } from '#contracts-adapter/chat-contract';
import type { NewMessage } from '#shared/types';

function cacheKey(requestId: string, epoch: number) {
  return 'chat:snapshot:' + requestId + ':' + epoch;
}
export async function cacheTurnText(event: ChatSessionStreamEvent) {
  if (
    event.type !== 'assistant_delta' ||
    !event.requestId ||
    !event.accountId ||
    !event.epoch ||
    event.snapshot.length > 60000 ||
    hasToolMarkup(event.snapshot)
  )
    return;
  const key = cacheKey(event.requestId, event.epoch);
  const sealed = encodeRuntimeIpc(
    event.accountId,
    key,
    JSON.stringify({ ...event, delta: '' }),
    120000,
  );
  await getRedis().set(key, sealed, 'EX', 120);
}

export async function readTurn(
  owner: string,
  sessionId: string,
  id: string,
  after = 0,
  epoch?: number,
) {
  const db = getDbPool();
  const {
    rows: [row],
  } = await db.query<{
    state: string;
    epoch: number;
    account_id: string;
    outcome: string;
    charge: string;
    final: NewMessage | null;
    cancelled: boolean;
  }>(
    `
  SELECT a.account_id,a.state,a.execution_epoch epoch,a.outcome,b.charge_state charge,
   CASE WHEN m.id IS NOT NULL THEN to_jsonb(m) END final,a.cancel_requested_at IS NOT NULL cancelled
  FROM agent_requests a JOIN chat_sessions s ON s.id=a.session_id AND s.user_id=a.owner_user_id AND s.account_id=a.account_id AND s.deleted_at IS NULL
  LEFT JOIN agent_result_deliveries d ON d.request_id=a.request_id AND d.account_id=a.account_id AND d.delivered
  LEFT JOIN messages m ON m.id=d.final_message_id AND m.session_id=s.id AND m.account_id=s.account_id AND m.deleted_at IS NULL
  LEFT JOIN billing_request_reservations b ON b.request_id=a.request_id AND b.user_id=s.user_id
  WHERE a.owner_user_id=$1 AND a.session_id=$2 AND a.request_id=$3`,
    [owner, sessionId, id],
  );
  if (!row) return null;
  const events: ChatSessionStreamEvent[] = [];
  const message = row.final ? toMessageDto(row.final) : null;
  if (message) await projectQuestionStatus(sessionId, [message]);
  const result = {
    request_id: id,
    epoch: row.epoch,
    state: row.state,
    outcome:
      message?.metadata?.outcome === 'invalid_output'
        ? 'invalid_output'
        : row.outcome,
    billing: row.charge,
    stopping: row.cancelled,
    message,
    events,
  };
  if (row.state !== 'running' || row.cancelled) return result;
  const cursor = epoch === undefined || row.epoch === epoch ? after : 0;
  const key = cacheKey(id, row.epoch);
  const [{ rows }, sealed] = await Promise.all([
    db.query(
      `SELECT event,step_no FROM turn_steps WHERE request_id=$1 AND execution_epoch=$2
       AND coalesce((event->>'sequence')::int,step_no)>$3 ORDER BY step_no LIMIT 40`,
      [id, row.epoch, cursor],
    ),
    Promise.resolve()
      .then(() => getRedis().get(key))
      .catch(() => null),
  ]);
  for (const { event, step_no } of rows) {
    const sequence = event.sequence ?? step_no;
    events.push({
      requestId: id,
      sessionId,
      epoch: row.epoch,
      sequence,
      timestamp: event.at,
      eventId: id + ':' + row.epoch + ':' + sequence,
      type: event.tool_status === 'running' ? 'tool_start' : 'tool_end',
      toolName: event.tool_name,
      toolCallId: event.tool_call_id,
      isError: event.tool_status === 'failed',
    });
  }
  if (sealed) {
    let snapshot: ChatSessionStreamEvent | undefined;
    try {
      const part = JSON.parse(decodeRuntimeIpc(row.account_id, key, sealed));
      if (
        part.type === 'assistant_delta' &&
        typeof part.snapshot === 'string' &&
        !hasToolMarkup(part.snapshot) &&
        !hasToolMarkup(part.delta ?? '') &&
        part.requestId === id &&
        part.epoch === row.epoch &&
        part.sequence > cursor &&
        part.sessionId === sessionId &&
        part.accountId === row.account_id
      )
        snapshot = part;
    } catch {
      snapshot = undefined;
    }
    if (snapshot) events.push(snapshot);
  }
  events.sort((a, b) => a.sequence! - b.sequence!);
  return result;
}
