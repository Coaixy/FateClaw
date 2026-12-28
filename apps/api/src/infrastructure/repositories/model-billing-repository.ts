import { MAX_OVERDRAFT_COINS } from '#infrastructure/config';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';
import { roundCoinsToCents } from '#shared/balance-coins';
import { getUserByIdUsing } from './users-repository.js';
import {
  expireLockedGrants,
  pendingExposure,
  deductModelChargeCoinsAllowDebt,
  insertWalletTransaction,
} from './wallet-repository.js';

export async function listTurnCharges(filters: {
  user_id?: string;
  charge_state?: 'charged' | 'pending';
  limit?: number;
  offset?: number;
}) {
  const from = `FROM turn_charges b JOIN wallets w ON w.id=b.wallet_id WHERE ($1::text IS NULL OR w.user_id=$1)
    AND ($2::text IS NULL OR b.charge_state=$2)`;
  const values = [filters.user_id ?? null, filters.charge_state ?? null];
  const db = getDbPool();
  const { rows } = await db.query(
    `SELECT b.request_id,w.user_id,b.model_config_id,b.charge_state,b.created_at,b.updated_at,
        b.charged_at,b.received_at,b.held::float8,b.waived,b.input_tokens::float8,b.output_tokens::float8,b.actual_charge_coins::float8,
        b.raw_charge_coins::float8,b.max_charge_coins::float8,b.input_rate::float8,b.output_rate::float8
    ${from} ORDER BY b.created_at DESC,b.request_id DESC LIMIT $3 OFFSET $4`,
    [...values, filters.limit ?? 50, filters.offset ?? 0],
  );
  const {
    rows: [{ total }],
  } = await db.query(`SELECT count(*)::int total ${from}`, values);
  return { charges: rows, total };
}

// The receipt is finalized with the reply. Neither the sweeper nor a caller can supply token counts.
export function settleTurnCharge(requestId: string) {
  return transaction(async (db) => {
    const {
      rows: [owner],
    } = await db.query(
      `SELECT w.user_id FROM turn_charges b JOIN wallets w ON w.id=b.wallet_id
    WHERE b.request_id=$1 AND b.received_at IS NOT NULL`,
      [requestId],
    );
    if (!owner?.user_id) return null;
    const user = await getUserByIdUsing(db, owner.user_id, { forUpdate: true });
    if (!user) return null;
    const {
      rows: [charge],
    } = await db.query(
      `SELECT b.*,round((input_tokens*input_rate+output_tokens*output_rate)/1000000,2)::float8 cost
    FROM turn_charges b JOIN wallets w ON w.id=b.wallet_id
    WHERE request_id=$1 AND w.user_id=$2 AND b.received_at IS NOT NULL FOR UPDATE OF b`,
      [requestId, user.id],
    );
    if (!charge) return null;
    if (charge.charge_state === 'charged')
      return {
        actualChargeCoins: Number(charge.actual_charge_coins),
        rawChargeCoins: Number(charge.raw_charge_coins),
      };
    const rawChargeCoins = charge.waived ? 0 : Number(charge.cost);
    if (!Number.isFinite(rawChargeCoins) || rawChargeCoins < 0)
      throw new Error('费用凭据无效');
    await expireLockedGrants(db, user.id);
    const { held } = await pendingExposure(db, user.id, requestId);
    const remaining = Math.max(
      0,
      user.purchased_coins + user.bonus_coins + MAX_OVERDRAFT_COINS - held,
    );
    const actualChargeCoins = roundCoinsToCents(
      Math.min(rawChargeCoins, remaining, charge.max_charge_coins ?? Infinity),
    );
    if (actualChargeCoins > 0) {
      const deduction = await deductModelChargeCoinsAllowDebt(
        db,
        user,
        actualChargeCoins,
      );
      await insertWalletTransaction(db, {
        userId: user.id,
        requestId,
        kind: 'overage_charge',
        amountCoins: -actualChargeCoins,
        balanceSource: deduction.balanceSource,
        note: '解读用量扣费',
        metadata: {
          requestTokens:
            Number(charge.input_tokens) + Number(charge.output_tokens),
          requestCostCoins: actualChargeCoins,
          rawRequestCostCoins: rawChargeCoins,
          maxChargeCoins:
            charge.max_charge_coins === null
              ? undefined
              : Number(charge.max_charge_coins),
          bonusDeducted: deduction.bonusDeducted,
          purchasedDeducted: deduction.purchasedDeducted,
          grantDeductions: deduction.grantDeductions,
        },
      });
    }
    await db.query(
      `UPDATE turn_charges SET charge_state='charged',held=0,actual_charge_coins=$2,raw_charge_coins=$3,
    charged_at=clock_timestamp(),updated_at=clock_timestamp() WHERE request_id=$1`,
      [requestId, actualChargeCoins, rawChargeCoins],
    );
    await db.query(
      `UPDATE messages m SET metadata=coalesce(m.metadata,'{}')||$2::jsonb FROM turns t
     WHERE t.request_id=$1 AND m.id=t.final_message_id AND m.user_id=t.owner_user_id`,
      [
        requestId,
        {
          billing_status: charge.waived ? 'waived' : 'settled',
          actual_charge_coins: actualChargeCoins,
          raw_charge_coins: rawChargeCoins,
        },
      ],
    );
    return { actualChargeCoins, rawChargeCoins };
  });
}

export async function getMonthlyModelChargeCoinsByUserIds(
  userIds: string[],
  yearMonth = new Date().toISOString().slice(0, 7),
) {
  if (!userIds.length) return new Map<string, number>();
  const { rows } = await getDbPool().query<{ user_id: string; total: number }>(
    `SELECT w.user_id,sum(t.actual_charge_coins)::float8 AS total
   FROM turn_charges t JOIN wallets w ON w.id=t.wallet_id WHERE w.user_id=ANY($1::text[]) AND charge_state='charged'
   AND charged_at >= $2::timestamptz AND charged_at < ($2::timestamp + interval '1 month') AT TIME ZONE 'UTC' GROUP BY w.user_id`,
    [userIds, yearMonth + '-01T00:00:00Z'],
  );
  return new Map(rows.map((r) => [r.user_id, r.total]));
}
export async function getMonthlyModelChargeCoins(
  userId: string,
  yearMonth?: string,
) {
  return (
    (await getMonthlyModelChargeCoinsByUserIds([userId], yearMonth)).get(
      userId,
    ) ?? 0
  );
}
