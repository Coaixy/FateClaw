import { type FailureReason, failureMessages } from './failures.js';
export type { FailureReason } from './failures.js';
import {
  hasToolMarkup,
  checkChartClaims,
  type ReadingSource,
} from '@fateclaw/contracts/chat';
import { randomUUID } from 'node:crypto';
import { transaction } from '#infrastructure/transaction';
import type { ResponseIpcPayload } from '@fateclaw/contracts/agent';
import { getDbPool } from '#infrastructure/db-pool';
import {
  REQUEST_OWNER,
  type DurableRequest,
} from '#infrastructure/repositories/agent-requests-repository';
import { QUEUE_CHANNEL } from './admit.js';

export interface SharedTurn extends DurableRequest {
  engine: 'shared';
  execution_epoch: number;
  created_at: Date;
  started_at: Date;
  first_attempt_at: Date | null;
  decision: {
    publication: string;
    workClass?: 'ordinary' | 'complex';
    reason: string;
    matched: string[];
    answered?: boolean;
    chart?: string;
    board?: string;
    boards?: string[];
    boardOrigin?: 'created' | 'selected' | 'continued' | 'current';
  };
  metrics: Record<string, number>;
  outcome: string | null;
  result: ResponseIpcPayload | null;
}
export const MAX_ACTIVE_TURNS = 8;
// Two slots stay available for short turns. After 15 seconds, oldest-first
// promotion overrides class and owner preference, within the hard limits.
export const MAX_COMPLEX_TURNS = 6;

export async function activeRequest(
  sessionId: string,
  ownerId: string,
): Promise<string | null> {
  const {
    rows: [row],
  } = await getDbPool().query(
    `SELECT request_id FROM agent_requests
 WHERE session_id=$1 AND owner_user_id=$2 AND state IN ('queued','dispatched','running','result_ready') LIMIT 1`,
    [sessionId, ownerId],
  );
  return row?.request_id ?? null;
}
export async function cancelTurn(
  ownerId: string,
  sessionId: string,
  requestId?: string,
) {
  // Compatibility for already open pages with no turn id: bind once to the
  // visible request. A second statement may never cancel its successor.
  const id = requestId ?? (await activeRequest(sessionId, ownerId));
  if (!id) return;
  await getDbPool().query(
    `WITH stopped AS (
   UPDATE agent_requests SET decision=CASE WHEN cancel_requested_at IS NULL THEN decision||'{"stoppedByUser":true}'::jsonb ELSE decision END,
    cancel_requested_at=coalesce(cancel_requested_at,clock_timestamp())
   WHERE owner_user_id=$1 AND session_id=$2 AND request_id=$3 AND engine='shared'
    AND state IN('queued','running') RETURNING request_id)
   SELECT pg_notify($4,'stop:'||request_id) FROM stopped`,
    [ownerId, sessionId, id, QUEUE_CHANNEL],
  );
}

// A short cluster-wide claim lock protects counts across API instances. No
// database lock survives the return from this function or spans model I/O.
export async function claimTurn(): Promise<SharedTurn | undefined> {
  return transaction(async (db) => {
    const {
      rows: [lock],
    } = await db.query(
      "SELECT pg_try_advisory_xact_lock(hashtext('letfate:claim')) AS acquired",
    );
    if (!lock.acquired) return;
    const {
      rows: [row],
    } = await db.query<SharedTurn>(
      `WITH busy AS MATERIALIZED (
   SELECT owner_user_id,count(*) n,count(*) FILTER(WHERE decision->>'workClass'='complex') heavy
    FROM agent_requests WHERE engine='shared' AND state='running'
    AND lease_until>now() GROUP BY owner_user_id
  ), occupancy AS MATERIALIZED (
    SELECT coalesce(sum(n),0) live,coalesce(sum(heavy),0) heavy,
     (SELECT count(*) FROM provider_usage WHERE purpose<>'chat' AND attempt_status='dispatching'
      AND created_at>now()-interval '8 minutes') background FROM busy
  ), candidate AS (
   SELECT a.request_id FROM agent_requests a LEFT JOIN busy b ON b.owner_user_id=a.owner_user_id
   CROSS JOIN occupancy o
   WHERE a.engine='shared' AND (a.state='queued' OR (a.state='running' AND (a.lease_until IS NULL OR a.lease_until<=now())))
   AND coalesce(b.n,0)<2 AND o.live<$1
   AND (a.cancel_requested_at IS NOT NULL OR a.deadline_at<=now() OR a.first_attempt_at IS NOT NULL OR (
     o.live+o.background<$1 AND (a.decision->>'workClass' IS DISTINCT FROM 'complex' OR o.heavy+o.background<$4)
   ))
   ORDER BY (a.cancel_requested_at IS NOT NULL OR a.deadline_at<=now() OR a.first_attempt_at IS NOT NULL) DESC,
    (a.created_at<=now()-interval '15 seconds') DESC,
    CASE WHEN a.created_at<=now()-interval '15 seconds' THEN 0 ELSE coalesce(b.n,0) END,
    CASE WHEN a.created_at<=now()-interval '15 seconds' THEN 0 WHEN a.decision->>'workClass'='complex' THEN 1 ELSE 0 END,
    a.created_at,a.request_id
   FOR UPDATE OF a SKIP LOCKED LIMIT 1
  ) UPDATE agent_requests a SET state='running',execution_epoch=a.execution_epoch+1,
   execution_id=$2,lease_owner=$3,lease_until=now()+interval '60 seconds',
   started_at=coalesce(a.started_at,clock_timestamp()),updated_at=now(),
   metrics=a.metrics||jsonb_build_object('queueMs',floor(extract(epoch FROM (coalesce(a.started_at,clock_timestamp())-a.created_at))*1000))
   FROM candidate c WHERE a.request_id=c.request_id RETURNING a.*`,
      [MAX_ACTIVE_TURNS, randomUUID(), REQUEST_OWNER, MAX_COMPLEX_TURNS],
    );
    return row;
  });
}

export async function renewTurn(row: SharedTurn) {
  const renewed = await getDbPool().query(
    `UPDATE agent_requests SET lease_until=now()+interval '60 seconds'
  WHERE request_id=$1 AND execution_id=$2 AND execution_epoch=$3 AND state='running' AND lease_until>clock_timestamp()
   AND cancel_requested_at IS NULL AND deadline_at>clock_timestamp()`,
    [row.request_id, row.execution_id, row.execution_epoch],
  );
  return Boolean(renewed.rowCount);
}

export async function takeResult(): Promise<SharedTurn | undefined> {
  const {
    rows: [row],
  } = await getDbPool().query<SharedTurn>(
    `WITH slot AS (
  SELECT request_id FROM agent_requests WHERE state='result_ready' AND engine='shared'
   AND (lease_until IS NULL OR lease_until<=now()) ORDER BY updated_at FOR UPDATE SKIP LOCKED LIMIT 1
  ) UPDATE agent_requests a SET lease_until=now()+interval '30 seconds',lease_owner=$1
  FROM slot WHERE a.request_id=slot.request_id RETURNING a.*`,
    [REQUEST_OWNER],
  );
  return row;
}

export async function commitResult(
  row: SharedTurn,
  answer: ResponseIpcPayload | undefined,
  reason: FailureReason = 'unavailable',
  metrics: Record<string, number> = {},
) {
  return transaction(async (db) => {
    const id = row.request_id;
    const {
      rows: [lock],
    } = await db.query(
      `SELECT cancel_requested_at,decision->>'stoppedByUser' AS stopped,deadline_at<=clock_timestamp() expired,
      decision->>'boardOrigin'='created' AS created,
      CASE WHEN decision->>'boardOrigin' IN ('created','selected') THEN decision->>'board' END AS original
   FROM agent_requests WHERE request_id=$1 AND execution_id=$2 AND execution_epoch=$3
   AND state='running' AND lease_until>clock_timestamp() FOR UPDATE`,
      [id, row.execution_id, row.execution_epoch],
    );
    if (!lock) return false;
    // Plain-text tool syntax is never a valid response or a receipt.
    // Reject it before storage, settlement, streaming and history can diverge.
    const malformed =
      answer?.publicReasonCode === 'invalid_output' ||
      hasToolMarkup(answer?.text ?? '') ||
      answer?.assistantMessages?.some(hasToolMarkup);
    const evidence = answer?.metadata as
      { reading?: ReadingSource; fact_field?: string } | undefined;
    const conflict =
      answer?.publicReasonCode === 'fact_conflict' ||
      (answer?.status === 'success' &&
        checkChartClaims(
          answer.text ?? '',
          evidence?.reading,
          row.input.sessionBoardContexts ?? [],
        ));
    const outcome = lock.cancel_requested_at
      ? lock.stopped === 'true'
        ? 'user_stop'
        : 'withdrawn'
      : lock.expired
        ? 'timeout'
        : malformed
          ? 'invalid_output'
          : conflict
            ? 'fact_conflict'
            : answer?.status === 'success'
              ? 'success'
              : answer?.publicReasonCode === 'invalid_chart'
                ? 'invalid_chart'
                : reason;
    // A dispatch without a receipt is not evidence of no spend. It remains
    // visible for provider reconciliation and must never initiate a replay.
    await db.query(
      `UPDATE provider_usage SET attempt_status='unknown',finished_at=clock_timestamp()
    WHERE request_id=$1 AND attempt_status='dispatching'`,
      [id],
    );
    const {
      rows: [aggregate],
    } = await db.query(
      `SELECT
     coalesce(sum(input_tokens) FILTER(WHERE usage_known AND attempt_status=ANY($2)),0)::int AS input,
     coalesce(sum(output_tokens) FILTER(WHERE usage_known AND attempt_status=ANY($2)),0)::int AS output,
     count(*)::int AS attempts,count(*) FILTER(WHERE NOT usage_known)::int AS unknown
     FROM provider_usage WHERE request_id=$1 AND purpose='chat'`,
      [id, outcome === 'user_stop' ? ['success', 'cancelled'] : ['success']],
    );
    const usage = {
      promptTokens: aggregate.input,
      completionTokens: aggregate.output,
      totalTokens: aggregate.input + aggregate.output,
    };
    const ok = outcome === 'success';
    const result: ResponseIpcPayload = {
      ...(ok
        ? answer
        : {
            text:
              (outcome === 'invalid_output' || outcome === 'invalid_chart') &&
              lock.created
                ? '盘面已保存，这次解读没有完成。可以直接说“解读这张盘”，不用重排。'
                : failureMessages[outcome as keyof typeof failureMessages],
            publicReasonCode: outcome,
          }),
      type: 'response',
      status: ok ? 'success' : 'error',
      accountId: row.account_id,
      sessionId: row.session_id,
      requestId: id,
      ownerUserId: row.owner_user_id,
      userMessageId: row.user_message_id!,
      timestamp: new Date().toISOString(),
      model: answer?.model ?? row.runtime.model,
      provider: answer?.provider ?? row.runtime.piApi,
      usage,
      metadata: {
        ...(ok ? (answer?.metadata as object) : {}),
        ...(outcome === 'fact_conflict'
          ? {
              fact_field:
                typeof conflict === 'object'
                  ? conflict.field
                  : evidence?.fact_field,
            }
          : {}),
        ...(!ok && lock.original
          ? { retry_board_message_id: lock.original }
          : {}),
        duration_ms: Math.max(0, Date.now() - row.created_at.getTime()),
        ...(row.input.maxChargeCoins !== undefined
          ? { max_charge_coins: row.input.maxChargeCoins }
          : {}),
        ...(row.input.skipMemory ? { skip_memory: true } : {}),
        metered_rates: {
          input: row.runtime.inputTokenPricePerMillionCoins,
          output: row.runtime.outputTokenPricePerMillionCoins,
        },
        billing_status: !ok && outcome !== 'user_stop' ? 'waived' : 'pending',
        outcome,
      },
    };
    await db.query(
      `UPDATE agent_requests SET state='result_ready',result=$2,outcome=$3,lease_until=NULL,
     decision=decision||jsonb_build_object('matched',coalesce(
       (SELECT jsonb_agg(DISTINCT skill_id) FROM agent_skill_reads WHERE request_id=$1),'[]'::jsonb)),
     metrics=metrics||$4::jsonb,updated_at=clock_timestamp() WHERE request_id=$1`,
      [
        id,
        result,
        outcome,
        {
          ...metrics,
          attempts: aggregate.attempts,
          unknown: aggregate.unknown,
          durationMs: Date.now() - row.created_at.getTime(),
        },
      ],
    );
    await db.query('SELECT pg_notify($1,$2)', [QUEUE_CHANNEL, id]);
    return true;
  });
}
