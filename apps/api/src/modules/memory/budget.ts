import { randomUUID } from 'node:crypto';
import type { MemoryRuntimePolicy } from '@fateclaw/contracts/memory';
import type pg from 'pg';
import { getDbPool } from '#infrastructure/db-pool';
import { MemoryError } from './domain.js';
import { withMemoryTransaction } from './repository.js';

export interface MemoryBudgetReservation {
  id: string;
  day: string;
  purpose: string;
  ownerUserId: string;
  tokens: number;
  jobId?: string;
}

interface StoredMemoryBudgetReservation {
  id: string;
  job_id: string | null;
  owner_user_id: string;
  day: string;
  purpose: string;
  reserved_tokens: string | number;
}

interface MemoryBudgetSettlement {
  purpose: string;
  modelConfigId: string;
  model: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    estimated?: boolean;
    cacheRead?: number;
    estimatedOutput?: number;
  };
  durationMs: number;
}

const RESERVATION_RECOVERY_GRACE_MS = 5_000;

const budgetDay = () => new Date().toISOString().slice(0, 10);

function budgetExhausted(): MemoryError {
  return new MemoryError(
    '今日记忆处理预算已用完，任务将稍后继续',
    429,
    'MEMORY.BUDGET_EXHAUSTED',
  );
}

export async function assertMemoryBudgetOpen(
  policy: MemoryRuntimePolicy,
): Promise<void> {
  const { rows } = await getDbPool().query(
    'SELECT 1 FROM memory_daily_budgets WHERE day=$1 AND used_tokens+reserved_tokens>=$2',
    [budgetDay(), policy.daily_token_budget],
  );
  if (rows[0]) throw budgetExhausted();
}

export async function reserveMemoryBudget(args: {
  ownerUserId: string;
  purpose: string;
  tokens: number;
  policy: MemoryRuntimePolicy;
  jobId?: string;
  jobLeaseToken?: string;
}): Promise<MemoryBudgetReservation> {
  const day = budgetDay();
  const purpose = args.purpose;
  const limit = args.policy.daily_token_budget;
  const timeoutMs = args.policy.job_timeout_ms;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 2_147_483_647
  )
    throw new MemoryError(
      '记忆预算调用期限配置无效。',
      400,
      'MEMORY.INVALID_POLICY',
    );
  return withMemoryTransaction(async (db) => {
    if (args.jobId) {
      const job = await db.query(
        "SELECT 1 FROM memory_jobs WHERE id=$1 AND owner_user_id=$2 AND state='running' AND lease_token=$3 AND lease_until>clock_timestamp() FOR UPDATE",
        [args.jobId, args.ownerUserId, args.jobLeaseToken],
      );
      if (!job.rows[0])
        throw new MemoryError(
          '记忆任务租约已失效',
          409,
          'MEMORY.LEASE_EXPIRED',
        );
    }
    await db.query(
      'INSERT INTO memory_daily_budgets(day) VALUES($1) ON CONFLICT DO NOTHING',
      [day],
    );
    const { rows } = await db.query(
      `UPDATE memory_daily_budgets SET reserved_tokens=reserved_tokens+$2,calls=calls+1
       WHERE day=$1 AND used_tokens+reserved_tokens+$2<=$3 RETURNING day`,
      [day, args.tokens, limit],
    );
    if (!rows[0]) throw budgetExhausted();
    const reservation = {
      id: randomUUID(),
      day,
      purpose,
      ownerUserId: args.ownerUserId,
      tokens: args.tokens,
      jobId: args.jobId,
    };
    await db.query(
      `INSERT INTO memory_calls(id,job_id,owner_user_id,lease_token,day,purpose,reserved_tokens,deadline_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+$8::int*interval '1 millisecond')`,
      [
        reservation.id,
        args.jobId ?? null,
        args.ownerUserId,
        args.jobLeaseToken ?? null,
        day,
        purpose,
        args.tokens,
        timeoutMs,
      ],
    );
    return reservation;
  });
}

async function settleStoredMemoryBudget(
  db: pg.PoolClient,
  reservation: StoredMemoryBudgetReservation,
  result: MemoryBudgetSettlement,
): Promise<boolean> {
  const tokens = Number(reservation.reserved_tokens);
  const known = Boolean(result.usage && !result.usage.estimated);
  const input = result.usage?.inputTokens ?? tokens;
  const output = result.usage?.outputTokens ?? 0;
  const settled = await db.query(
    `UPDATE memory_calls SET state='settled', settled_at=clock_timestamp(), lease_token=NULL,
       purpose=$2, model_config_id=$3, model=$4,input_tokens=$5,output_tokens=$6,usage_known=$7,duration_ms=$8
     WHERE id=$1 AND state='pending' RETURNING settled_at`,
    [
      reservation.id,
      result.purpose,
      result.modelConfigId,
      result.model,
      input,
      output,
      known,
      result.durationMs,
    ],
  );
  if (!settled.rowCount) return false;
  // A recovered reservation counts against the budget, but cannot replace
  // missing provider usage with an estimate on the cost ledger.
  await db.query(
    `INSERT INTO model_calls AS existing(id,model_id,purpose,input_tokens,output_tokens,usage_known,
       attempt_status,finished_at,cache_read_tokens,estimated_output)
     VALUES('memory:'||$1,$2,'memory',$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT(id) DO UPDATE SET input_tokens=excluded.input_tokens,output_tokens=excluded.output_tokens,
       usage_known=excluded.usage_known,finished_at=excluded.finished_at,attempt_status=excluded.attempt_status,
       cache_read_tokens=excluded.cache_read_tokens,estimated_output=excluded.estimated_output
     WHERE existing.attempt_status IN ('dispatching','unknown')`,
    [
      reservation.id,
      result.modelConfigId,
      known ? input : 0,
      known ? output : 0,
      known,
      known ? 'success' : 'unknown',
      settled.rows[0].settled_at,
      result.usage?.cacheRead ?? null,
      result.usage?.estimatedOutput ?? null,
    ],
  );
  await db.query(
    'UPDATE memory_daily_budgets SET reserved_tokens=reserved_tokens-$2,used_tokens=used_tokens+$3 WHERE day=$1',
    [reservation.day, tokens, input + output],
  );
  return true;
}

export async function releaseUnsentMemoryBudget(
  reservation: MemoryBudgetReservation,
) {
  await withMemoryTransaction(async (db) => {
    await db.query(
      `WITH released AS (
      DELETE FROM memory_calls r WHERE r.id=$1 AND r.state='pending'
        AND NOT EXISTS(SELECT 1 FROM model_calls WHERE id='memory:'||r.id)
        RETURNING day,reserved_tokens
    ) UPDATE memory_daily_budgets b SET reserved_tokens=b.reserved_tokens-r.reserved_tokens,
      calls=b.calls-1 FROM released r WHERE b.day=r.day`,
      [reservation.id],
    );
  });
}

export async function settleMemoryBudget(
  reservation: MemoryBudgetReservation,
  result: MemoryBudgetSettlement,
): Promise<void> {
  await withMemoryTransaction(async (db) => {
    const locked = await db.query<StoredMemoryBudgetReservation>(
      "SELECT id,job_id,owner_user_id,day::text,purpose,reserved_tokens FROM memory_calls WHERE id=$1 AND state='pending' FOR UPDATE",
      [reservation.id],
    );
    if (!locked.rows[0]) return;
    await settleStoredMemoryBudget(db, locked.rows[0], result);
  });
}

export async function reconcileMemoryBudgetReservations(
  _policy: MemoryRuntimePolicy,
  options: { signal?: AbortSignal; limit?: number } = {},
): Promise<number> {
  const limit = options.limit ?? 100;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
    throw new MemoryError(
      '记忆预算恢复批量大小无效。',
      400,
      'MEMORY.INVALID_POLICY',
    );
  options.signal?.throwIfAborted();
  return withMemoryTransaction(async (db) => {
    const { rows } = await db.query<StoredMemoryBudgetReservation>(
      `SELECT r.id,r.job_id,r.owner_user_id,r.day::text,r.purpose,r.reserved_tokens
       FROM memory_calls r LEFT JOIN memory_jobs j ON j.id=r.job_id
       WHERE r.state='pending' AND r.deadline_at<=statement_timestamp()-$1::int*interval '1 millisecond'
         AND (r.job_id IS NULL OR j.id IS NULL OR j.state<>'running' OR j.lease_token IS DISTINCT FROM r.lease_token
           OR j.lease_until IS NULL OR j.lease_until<=clock_timestamp())
       ORDER BY r.deadline_at,r.id FOR UPDATE OF r SKIP LOCKED LIMIT $2`,
      [RESERVATION_RECOVERY_GRACE_MS, limit],
    );
    let recovered = 0;
    for (const row of rows) {
      options.signal?.throwIfAborted();
      if (
        await settleStoredMemoryBudget(db, row, {
          purpose: `${row.purpose}.recovered`,
          modelConfigId: 'unknown',
          model: 'unknown',
          durationMs: 0,
        })
      )
        recovered++;
    }
    options.signal?.throwIfAborted();
    return recovered;
  });
}
