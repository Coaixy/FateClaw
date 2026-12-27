import {
  toCoins,
  normalizeUserCoins,
  deductModelChargeCoinsAllowDebt,
  expireLockedGrants,
  pendingExposure,
  insertWalletTransaction,
} from './wallet-repository.js';
import type { User } from '#shared/types';
import type pg from 'pg';
import { getDbPool } from '#infrastructure/db-pool';
import { logger } from '#infrastructure/logger';
import { getUserByIdUsing } from './users-repository.js';
import { roundCoinsToCents } from '#shared/balance-coins';
import { MAX_OVERDRAFT_COINS } from '#infrastructure/config';

function numberFromMetadata(
  metadata: unknown,
  key: string,
): number | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = (metadata as Record<string, unknown>)[key];
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : undefined;
}

function normalizeBillingRequestReservationRow(
  row: BillingRequestReservationRow,
): BillingRequestReservationRow {
  return {
    ...row,
    reserved_coins: toCoins(row.reserved_coins),
    actual_charge_coins: toCoins(row.actual_charge_coins),
    total_overage_cost_coins: toCoins(row.total_overage_cost_coins),
  };
}

function normalizeMonthlyBillingStateRow(
  row: MonthlyBillingStateRow,
): MonthlyBillingStateRow {
  return {
    ...row,
    billed_overage_cost_coins: toCoins(row.billed_overage_cost_coins),
  };
}

export interface MonthlyBillingStateRow {
  user_id: string;
  year_month: string;
  billed_overage_tokens: number;
  billed_overage_cost_coins: number;
  updated_at: string;
}

export interface BillingRequestReservationRow {
  request_id: string;
  user_id: string;
  model_config_id: string | null;
  year_month: string;
  reserved_coins: number;
  hold_state: 'none' | 'held' | 'released';
  charge_state: 'pending' | 'charged';
  actual_charge_coins: number;
  total_overage_tokens: number;
  total_overage_cost_coins: number;
  note: string | null;
  metadata: unknown;
  released_at: string | null;
  charged_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BillingRequestReservationListResult {
  reservations: BillingRequestReservationRow[];
  total: number;
}

export interface ModelChargeSettlementResult {
  actualChargeCoins: number;
  rawChargeCoins: number;
  user: User;
}

export async function insertBillingRequestReservation(
  client: pg.PoolClient,
  input: {
    requestId: string;
    userId: string;
    modelConfigId?: string | null;
    yearMonth: string;
    reservedCoins: number;
    holdState: BillingRequestReservationRow['hold_state'];
    note?: string | null;
    metadata?: unknown;
  },
): Promise<void> {
  await client.query(
    `INSERT INTO billing_request_reservations
      (request_id, user_id, model_config_id, year_month, reserved_coins,
       hold_state, charge_state, note, metadata, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8, NOW(), NOW())
     ON CONFLICT (request_id) DO NOTHING`,
    [
      input.requestId,
      input.userId,
      input.modelConfigId ?? null,
      input.yearMonth,
      input.reservedCoins,
      input.holdState,
      input.note ?? null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ],
  );
}

export async function getBillingRequestReservationByRequestId(
  requestId: string,
): Promise<BillingRequestReservationRow | undefined> {
  const { rows } = await getDbPool().query(
    'SELECT * FROM billing_request_reservations WHERE request_id = $1',
    [requestId],
  );
  const row = rows[0] as BillingRequestReservationRow | undefined;
  return row ? normalizeBillingRequestReservationRow(row) : undefined;
}

export async function listBillingRequestReservations(opts?: {
  userId?: string;
  holdState?: BillingRequestReservationRow['hold_state'];
  chargeState?: BillingRequestReservationRow['charge_state'];
  limit?: number;
  offset?: number;
}): Promise<BillingRequestReservationRow[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  let idx = 1;
  if (opts?.userId) {
    where.push(`user_id = $${idx++}`);
    values.push(opts.userId);
  }
  if (opts?.holdState) {
    where.push(`hold_state = $${idx++}`);
    values.push(opts.holdState);
  }
  if (opts?.chargeState) {
    where.push(`charge_state = $${idx++}`);
    values.push(opts.chargeState);
  }
  values.push(Math.min(opts?.limit ?? 50, 200));
  values.push(Math.max(opts?.offset ?? 0, 0));
  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await getDbPool().query(
    `SELECT * FROM billing_request_reservations
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${idx++} OFFSET $${idx}`,
    values,
  );
  return (rows as BillingRequestReservationRow[]).map(
    normalizeBillingRequestReservationRow,
  );
}

export async function listBillingRequestReservationsPageForAdmin(
  opts: {
    userId?: string;
    holdState?: BillingRequestReservationRow['hold_state'];
    chargeState?: BillingRequestReservationRow['charge_state'];
    limit?: number;
    offset?: number;
  } = {},
): Promise<BillingRequestReservationListResult> {
  const where: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (opts.userId) {
    where.push(`user_id = $${idx++}`);
    values.push(opts.userId);
  }
  if (opts.holdState) {
    where.push(`hold_state = $${idx++}`);
    values.push(opts.holdState);
  }
  if (opts.chargeState) {
    where.push(`charge_state = $${idx++}`);
    values.push(opts.chargeState);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const { rows: countRows } = await getDbPool().query(
    `SELECT COUNT(*) AS cnt
     FROM billing_request_reservations
     ${whereClause}`,
    values,
  );

  const { rows } = await getDbPool().query(
    `SELECT *
     FROM billing_request_reservations
     ${whereClause}
     ORDER BY created_at DESC
     LIMIT $${idx++} OFFSET $${idx++}`,
    [...values, limit, offset],
  );

  return {
    reservations: (rows as BillingRequestReservationRow[]).map(
      normalizeBillingRequestReservationRow,
    ),
    total: Number((countRows[0] as { cnt: string }).cnt),
  };
}

export async function reconcileStaleBillingReservations(
  staleBeforeIso: string,
  limit = 100,
): Promise<{ released: number; requestIds: string[] }> {
  const { rows } = await getDbPool().query(
    `SELECT *
     FROM billing_request_reservations
     WHERE hold_state = 'held'
       AND charge_state = 'pending'
       AND updated_at < $1
     ORDER BY updated_at ASC
     LIMIT $2`,
    [staleBeforeIso, Math.min(Math.max(limit, 1), 200)],
  );
  let released = 0;
  const requestIds: string[] = [];

  for (const row of (rows as BillingRequestReservationRow[]).map(
    normalizeBillingRequestReservationRow,
  )) {
    try {
      await releaseUserBalanceReservation(row.request_id, '陈旧预留自动释放', {
        source: 'reconcile',
      });
      released++;
      requestIds.push(row.request_id);
    } catch (err) {
      logger.warn({ requestId: row.request_id, err }, '自动释放陈旧预留失败');
    }
  }

  return { released, requestIds };
}

export async function listStalePendingReservations(
  staleBeforeIso: string,
  limit = 100,
): Promise<BillingRequestReservationRow[]> {
  const { rows } = await getDbPool().query(
    `SELECT *
     FROM billing_request_reservations r
     WHERE charge_state = 'pending'
       AND created_at < $1
       AND (r.metadata ? 'usageReceipt' OR NOT EXISTS (SELECT 1 FROM agent_requests a WHERE a.request_id=r.request_id)
         OR EXISTS (SELECT 1 FROM conversation_logs l WHERE l.request_id=r.request_id)
         OR EXISTS (
           SELECT 1 FROM agent_requests a WHERE a.request_id=r.request_id
             AND a.engine='legacy' AND a.state IN ('result_ready','completed')
             AND (a.result #> '{metadata,synthetic_terminal}') IS DISTINCT FROM 'true'::jsonb
             AND (jsonb_typeof(a.result #> '{usage,promptTokens}') = 'number'
               OR jsonb_typeof(a.result #> '{usage,completionTokens}') = 'number'
               OR jsonb_typeof(a.result #> '{usage,totalTokens}') = 'number')
         ))
     ORDER BY created_at ASC
     LIMIT $2`,
    [staleBeforeIso, Math.min(Math.max(limit, 1), 500)],
  );
  return (rows as BillingRequestReservationRow[]).map(
    normalizeBillingRequestReservationRow,
  );
}

async function getModelChargeSettlementMetadataUsing(
  client: pg.PoolClient,
  requestId: string,
): Promise<{
  rawChargeCoins?: number;
}> {
  const { rows } = await client.query(
    `SELECT metadata
     FROM wallet_transactions
     WHERE request_id = $1
       AND kind = 'overage_charge'
     ORDER BY created_at ASC
     LIMIT 1`,
    [requestId],
  );
  const metadata = (rows[0] as { metadata?: unknown } | undefined)?.metadata;
  return {
    rawChargeCoins: numberFromMetadata(metadata, 'rawRequestCostCoins'),
  };
}

export async function reserveUserBalanceCoins(input: {
  userId: string;
  amountCoins: number;
  requestId: string;
  yearMonth: string;
  modelConfigId?: string | null;
  note?: string | null;
  metadata?: unknown;
}): Promise<{ user: User; reservedCoins: number }> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: existingRows } = await client.query(
      'SELECT * FROM billing_request_reservations WHERE request_id = $1 FOR UPDATE',
      [input.requestId],
    );
    const existing = existingRows[0]
      ? normalizeBillingRequestReservationRow(
          existingRows[0] as BillingRequestReservationRow,
        )
      : undefined;
    if (existing) {
      const existingUser = await getUserByIdUsing(client, existing.user_id);
      if (!existingUser) {
        throw new Error('用户不存在');
      }
      await client.query('COMMIT');
      return {
        user: normalizeUserCoins(existingUser),
        reservedCoins: existing.reserved_coins,
      };
    }

    const user = await getUserByIdUsing(client, input.userId);
    if (!user) {
      throw new Error('用户不存在');
    }

    await insertBillingRequestReservation(client, {
      requestId: input.requestId,
      userId: input.userId,
      modelConfigId: input.modelConfigId ?? null,
      yearMonth: input.yearMonth,
      reservedCoins: 0,
      holdState: 'none',
      note: input.note ?? null,
      metadata: input.metadata,
    });

    await client.query('COMMIT');
    return {
      user: normalizeUserCoins(user),
      reservedCoins: 0,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function releaseUserBalanceReservation(
  requestId: string,
  note?: string | null,
  metadata?: unknown,
): Promise<User> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: reservationRows } = await client.query(
      `SELECT * FROM billing_request_reservations
       WHERE request_id = $1
       FOR UPDATE`,
      [requestId],
    );
    const reservation = reservationRows[0]
      ? normalizeBillingRequestReservationRow(
          reservationRows[0] as BillingRequestReservationRow,
        )
      : undefined;
    if (!reservation) {
      throw new Error('预留记录不存在');
    }
    const user = await getUserByIdUsing(client, reservation.user_id, {
      forUpdate: true,
    });
    if (!user) {
      throw new Error('用户不存在');
    }

    const releasable =
      reservation.hold_state === 'held' ? reservation.reserved_coins : 0;
    const nextReservedCoins = Math.max(0, user.reserved_coins - releasable);
    const { rows: updatedRows } = await client.query(
      `UPDATE users
       SET reserved_coins = $1
       WHERE id = $2
       RETURNING *`,
      [nextReservedCoins, reservation.user_id],
    );

    await client.query(
      `UPDATE billing_request_reservations
       SET hold_state = CASE WHEN hold_state = 'held' THEN 'released' ELSE hold_state END,
           released_at = CASE WHEN hold_state = 'held' THEN NOW() ELSE released_at END,
           note = COALESCE($2, note),
           metadata = COALESCE($3, metadata),
           updated_at = NOW()
       WHERE request_id = $1`,
      [requestId, note ?? null, metadata ? JSON.stringify(metadata) : null],
    );

    await client.query('COMMIT');
    return normalizeUserCoins(updatedRows[0] as User);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function settleUserModelChargeCoins(
  requestId: string,
  requestTokens: number,
  requestCostCoins: number,
): Promise<ModelChargeSettlementResult> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const { rows: reservationRows } = await client.query(
      `SELECT * FROM billing_request_reservations
       WHERE request_id = $1
       FOR UPDATE`,
      [requestId],
    );
    const reservation = reservationRows[0]
      ? normalizeBillingRequestReservationRow(
          reservationRows[0] as BillingRequestReservationRow,
        )
      : undefined;
    if (!reservation) {
      throw new Error('预留记录不存在');
    }
    if (reservation.charge_state === 'charged') {
      const existingUser = await getUserByIdUsing(client, reservation.user_id, {
        forUpdate: true,
      });
      if (!existingUser) {
        throw new Error('用户不存在');
      }
      const settlementMetadata = await getModelChargeSettlementMetadataUsing(
        client,
        requestId,
      );
      await client.query('COMMIT');
      return {
        actualChargeCoins: reservation.actual_charge_coins,
        rawChargeCoins:
          settlementMetadata.rawChargeCoins ??
          reservation.total_overage_cost_coins,
        user: normalizeUserCoins(existingUser),
      };
    }

    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('billing:settle:' || $1))",
      [reservation.user_id],
    );

    const user = await getUserByIdUsing(client, reservation.user_id, {
      forUpdate: true,
    });
    if (!user) {
      throw new Error('用户不存在');
    }

    const { rows: monthlyRows } = await client.query(
      `INSERT INTO monthly_billing_state
        (user_id, year_month, billed_overage_tokens, billed_overage_cost_coins,
         updated_at)
       VALUES ($1, $2, 0, 0, NOW())
       ON CONFLICT (user_id, year_month)
       DO UPDATE SET updated_at = monthly_billing_state.updated_at
       RETURNING *`,
      [reservation.user_id, reservation.year_month],
    );
    const monthlyState = normalizeMonthlyBillingStateRow(
      monthlyRows[0] as MonthlyBillingStateRow,
    );
    const previousChargeCoins = toCoins(monthlyState.billed_overage_cost_coins);
    const rawChargeCoins = roundCoinsToCents(Math.max(0, requestCostCoins));
    const normalizedUser = normalizeUserCoins(user);
    let protectedCoins = 0;
    if (
      reservation.metadata &&
      typeof reservation.metadata === 'object' &&
      'usageReceipt' in reservation.metadata
    ) {
      if (normalizedUser.bonus_coins > 0) {
        const { totalCoinsExpired } = await expireLockedGrants(
          client,
          reservation.user_id,
        );
        normalizedUser.bonus_coins = roundCoinsToCents(
          Math.max(0, normalizedUser.bonus_coins - totalCoinsExpired),
        );
      }
      const { held } = await pendingExposure(
        client,
        reservation.user_id,
        requestId,
      );
      protectedCoins = held + Math.max(0, normalizedUser.reserved_coins);
    }
    const spendableCoins =
      normalizedUser.bonus_coins +
      normalizedUser.purchased_coins -
      protectedCoins;
    const maxDeductibleCoins = Math.max(
      0,
      spendableCoins + MAX_OVERDRAFT_COINS,
    );
    const limit = numberFromMetadata(reservation.metadata, 'maxChargeCoins');
    const actualChargeCoins = roundCoinsToCents(
      Math.min(
        rawChargeCoins,
        maxDeductibleCoins,
        limit === undefined ? Infinity : Math.max(0, limit),
      ),
    );
    const nextChargeCoins = roundCoinsToCents(
      previousChargeCoins + actualChargeCoins,
    );

    const deduction = await deductModelChargeCoinsAllowDebt(
      client,
      normalizedUser,
      actualChargeCoins,
    );

    await client.query(
      `UPDATE monthly_billing_state
       SET billed_overage_tokens = billed_overage_tokens + $1,
           billed_overage_cost_coins = $2,
           updated_at = NOW()
       WHERE user_id = $3 AND year_month = $4`,
      [
        requestTokens,
        nextChargeCoins,
        reservation.user_id,
        reservation.year_month,
      ],
    );

    await client.query(
      `UPDATE billing_request_reservations
       SET hold_state = CASE WHEN hold_state = 'held' THEN 'released' ELSE hold_state END,
          charge_state = 'charged',
           actual_charge_coins = $2,
           total_overage_tokens = $3,
           total_overage_cost_coins = $4,
           released_at = CASE WHEN hold_state = 'held' THEN NOW() ELSE released_at END,
           charged_at = NOW(),
           updated_at = NOW()
       WHERE request_id = $1`,
      [requestId, actualChargeCoins, requestTokens, rawChargeCoins],
    );

    if (actualChargeCoins > 0) {
      await insertWalletTransaction(client, {
        userId: reservation.user_id,
        kind: 'overage_charge',
        amountCoins: -actualChargeCoins,
        balanceSource: deduction.balanceSource,
        requestId,
        note: '模型 Token 扣费',
        metadata: {
          yearMonth: reservation.year_month,
          requestTokens,
          requestCostCoins: actualChargeCoins,
          rawRequestCostCoins: rawChargeCoins,
          ...(limit !== undefined ? { maxChargeCoins: limit } : {}),
          previousChargeCoins,
          nextChargeCoins,
          bonusDeducted: deduction.bonusDeducted,
          purchasedDeducted: deduction.purchasedDeducted,
          grantDeductions: deduction.grantDeductions,
        },
      });
    }

    await client.query('COMMIT');
    return {
      actualChargeCoins,
      rawChargeCoins,
      user: deduction.user,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getMonthlyModelChargeCoins(
  userId: string,
  yearMonth?: string,
): Promise<number> {
  const ym = yearMonth ?? new Date().toISOString().slice(0, 7);
  const { rows } = await getDbPool().query(
    `SELECT COALESCE(billed_overage_cost_coins, 0) AS total
     FROM monthly_billing_state
     WHERE user_id = $1 AND year_month = $2`,
    [userId, ym],
  );
  return Number(
    (rows[0] as { total: string | number } | undefined)?.total ?? 0,
  );
}

export async function getMonthlyModelChargeCoinsByUserIds(
  userIds: string[],
  yearMonth?: string,
): Promise<Map<string, number>> {
  const result = new Map(userIds.map((userId) => [userId, 0]));
  if (userIds.length === 0) return result;
  const ym = yearMonth ?? new Date().toISOString().slice(0, 7);
  const { rows } = await getDbPool().query(
    `SELECT user_id, COALESCE(billed_overage_cost_coins, 0) AS total
     FROM monthly_billing_state
     WHERE user_id = ANY($1::text[])
       AND year_month = $2`,
    [userIds, ym],
  );
  for (const row of rows as Array<{
    user_id: string;
    total: string | number;
  }>) {
    result.set(row.user_id, Number(row.total));
  }
  return result;
}
