import type { DbQueryable } from '#infrastructure/db-pool';
/** Reply persistence and the allowance transition share the caller's transaction. */
export async function settleBenefitTurn(
  db: DbQueryable,
  requestId: string,
  success: boolean,
  cancelled = false,
): Promise<'consumed' | 'released' | null> {
  const { rows } = await db.query(
    `SELECT * FROM benefit_requests WHERE request_id=$1 FOR UPDATE`,
    [requestId],
  );
  const request = rows[0];
  if (!request) return null;
  if (request.state === 'consumed' || request.state === 'released')
    return request.state;
  const cancellation = await db.query<{ cancelled: boolean }>(
    'SELECT cancel_requested_at IS NOT NULL AS cancelled FROM agent_requests WHERE request_id=$1',
    [requestId],
  );
  const stopped = cancelled || cancellation.rows[0]?.cancelled;
  const consume = stopped ? request.answer_visible : success;
  const failed = !consume && request.model_calls > 0;
  await db.query(
    `UPDATE benefit_daily_usage SET reserved_turns=GREATEST(0,reserved_turns-1),
    consumed_turns=consumed_turns+$3,failed_turns=failed_turns+$4,
    retry_after_at=CASE WHEN $4>0 THEN now()+interval '30 seconds' ELSE retry_after_at END
    WHERE user_id=$1 AND allowance_date=$2`,
    [request.user_id, request.allowance_date, consume ? 1 : 0, failed ? 1 : 0],
  );
  await db.query('UPDATE benefit_requests SET state=$2 WHERE request_id=$1', [
    requestId,
    consume ? 'consumed' : 'released',
  ]);
  return consume ? 'consumed' : 'released';
}
