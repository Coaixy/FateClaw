import type { User, BalanceGrantSource } from '#shared/types';
import type pg from 'pg';
import { roundCoinsToCents } from '#shared/balance-coins';
import { getDbPool } from '#infrastructure/db-pool';
import { getUserByIdUsing } from './users-repository.js';

export function toCoins(value: unknown): number {
  if (
    (typeof value !== 'number' && typeof value !== 'string') ||
    (typeof value === 'string' && !value.trim()) ||
    !Number.isFinite(Number(value))
  )
    throw new Error('账本金额无效');
  return Number(value);
}

function normalizeWalletTransactionRow(
  row: WalletTransactionRow,
): WalletTransactionRow {
  return {
    ...row,
    amount_coins: toCoins(row.amount_coins),
  };
}

function normalizeAdminWalletTransactionRow(
  row: AdminWalletTransactionRow,
): AdminWalletTransactionRow {
  return {
    ...row,
    ...normalizeWalletTransactionRow(row),
    user_phone: row.user_phone ?? null,
  };
}

function normalizeBalanceGrantRow(row: BalanceGrantRow): BalanceGrantRow {
  return {
    ...row,
    amount_coins: toCoins(row.amount_coins),
    remaining_coins: toCoins(row.remaining_coins),
  };
}

export interface WalletTransactionRow {
  reply_session_id?: string | null;
  reply_message_id?: string | null;
  reply_archived?: boolean;
  id: string;
  user_id: string;
  kind: string;
  amount_coins: number;
  balance_source: 'purchased' | 'bonus' | 'mixed' | null;
  balance_grant_id: string | null;
  request_id: string | null;
  note: string | null;
  metadata: unknown;
  created_at: string;
}

export interface AdminWalletTransactionRow extends WalletTransactionRow {
  user_phone: string | null;
}

export interface AdminWalletTransactionListResult {
  transactions: AdminWalletTransactionRow[];
  total: number;
}

function inferBalanceSourceFromKind(
  kind: string,
): 'purchased' | 'bonus' | 'mixed' | null {
  switch (kind) {
    case 'recharge_topup':
    case 'manual_topup':
    case 'manual_adjustment':
      return 'purchased';
    case 'overage_charge':
      return 'mixed';
    default:
      return null;
  }
}

export async function insertWalletTransaction(
  client: pg.PoolClient,
  input: {
    userId: string;
    kind: string;
    amountCoins?: number;
    balanceSource?: 'purchased' | 'bonus' | 'mixed' | null;
    balanceGrantId?: string | null;
    requestId?: string | null;
    note?: string | null;
    metadata?: unknown;
  },
): Promise<string> {
  const amountCoins = roundCoinsToCents(input.amountCoins ?? 0);
  const balanceSource =
    input.balanceSource !== undefined
      ? input.balanceSource
      : inferBalanceSourceFromKind(input.kind);

  const id = `wtx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  await client.query(
    `INSERT INTO wallet_transactions
      (id, wallet_id, kind,
       amount_coins, balance_source, balance_grant_id,
       request_id, note, metadata, created_at)
     VALUES ($1,(SELECT id FROM wallets WHERE user_id=$2),$3,$4,$5,$6,$7,$8,$9,now())`,
    [
      id,
      input.userId,
      input.kind,
      amountCoins,
      balanceSource,
      input.balanceGrantId ?? null,
      input.requestId ?? null,
      input.note ?? null,
      input.metadata ? JSON.stringify(input.metadata) : null,
    ],
  );
  return id;
}

export async function getWalletTransactionsByUserId(
  userId: string,
  limit = 20,
): Promise<WalletTransactionRow[]> {
  const { rows } = await getDbPool().query(
    `SELECT
       id,
       $1::text AS user_id,
       kind,
       amount_coins::float8 AS amount_coins,
       balance_source,
       balance_grant_id,
       request_id,
       note,
       metadata,
       created_at
     FROM wallet_transactions
     WHERE wallet_id=(SELECT id FROM wallets WHERE user_id=$1)
     ORDER BY created_at DESC
     LIMIT $2`,
    [userId, limit],
  );
  return (rows as WalletTransactionRow[]).map(normalizeWalletTransactionRow);
}

export async function listWalletTransactionsForAdmin(
  opts: {
    userId?: string;
    kind?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<AdminWalletTransactionListResult> {
  const where: string[] = [];
  const values: unknown[] = [];
  let idx = 1;

  if (opts.userId) {
    where.push(`w.user_id = $${idx++}`);
    values.push(opts.userId);
  }
  if (opts.kind) {
    where.push(`wt.kind = $${idx++}`);
    values.push(opts.kind);
  }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(opts.limit ?? 80, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);

  const { rows: countRows } = await getDbPool().query(
    `SELECT COUNT(*) AS cnt
     FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id
     ${whereClause}`,
    values,
  );

  const { rows } = await getDbPool().query(
    `SELECT wt.id,
            w.user_id,
            wt.kind,
            wt.amount_coins::float8 AS amount_coins,
            wt.balance_source,
            wt.balance_grant_id,
            wt.request_id,
            wt.note,
            wt.metadata,
            wt.created_at,
            u.phone AS user_phone
     FROM wallet_transactions wt JOIN wallets w ON w.id=wt.wallet_id
     LEFT JOIN users u ON u.id = w.user_id
     ${whereClause}
     ORDER BY wt.created_at DESC
     LIMIT $${idx++} OFFSET $${idx}`,
    [...values, limit, offset],
  );

  return {
    transactions: (rows as AdminWalletTransactionRow[]).map(
      normalizeAdminWalletTransactionRow,
    ),
    total: Number((countRows[0] as { cnt: string }).cnt),
  };
}

export async function getVisibleWalletTransactionsByUserId(
  userId: string,
  limit = 20,
  before?: string,
): Promise<WalletTransactionRow[]> {
  const { rows } = await getDbPool().query(
    `WITH ledger AS (
     SELECT w.*,p.user_id FROM wallet_transactions w JOIN wallets p ON p.id=w.wallet_id WHERE p.user_id=$1 AND w.amount_coins<>0
       AND ($3::text IS NULL OR (w.created_at,w.id)<(SELECT a.created_at,a.id FROM wallet_transactions a WHERE a.id=$3 AND a.wallet_id=w.wallet_id))
     ORDER BY w.created_at DESC,w.id DESC LIMIT $2
    )
    SELECT w.id,w.user_id,w.kind,w.amount_coins::float8 AS amount_coins,
      w.balance_source,w.balance_grant_id,w.request_id,w.note,w.metadata,w.created_at,
      CASE WHEN s.deleted_at IS NULL AND m.id IS NOT NULL THEN s.id END AS reply_session_id,
      CASE WHEN s.deleted_at IS NULL THEN m.id END AS reply_message_id,
      s.deleted_at IS NOT NULL AS reply_archived
    FROM ledger w LEFT JOIN turns a ON w.kind='overage_charge' AND a.request_id=w.request_id AND a.owner_user_id=w.user_id
    LEFT JOIN chat_sessions s ON s.id=a.session_id AND s.user_id=w.user_id
    LEFT JOIN messages m ON m.session_id=s.id AND m.id=a.final_message_id
      AND m.role='assistant' AND m.metadata->>'request_id'=w.request_id AND m.deleted_at IS NULL AND m.user_id=w.user_id
    ORDER BY w.created_at DESC,w.id DESC`,
    [userId, limit, before ?? null],
  );
  return (rows as WalletTransactionRow[]).map(normalizeWalletTransactionRow);
}

export interface BalanceGrantRow {
  id: string;
  user_id: string;
  source: string;
  granted_by: string | null;
  amount_coins: number;
  remaining_coins: number;
  note: string | null;
  expires_at: string | null;
  status: 'active' | 'exhausted' | 'expired' | 'revoked';
  created_at: string;
  updated_at: string;
}

async function getAvailableBonusBatches(
  client: pg.PoolClient,
  userId: string,
  chargeCoins: number,
): Promise<BalanceGrantRow[]> {
  const { rows } = await client.query(
    `WITH ordered AS (
       SELECT
         id,
         COALESCE(
           SUM(remaining_coins) OVER (
             ORDER BY expires_at ASC NULLS LAST, created_at ASC, id ASC
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ),
           0
         ) AS coins_before
       FROM balance_grants
       WHERE wallet_id=(SELECT id FROM wallets WHERE user_id=$1)
         AND status = 'active'
         AND remaining_coins > 0
         AND (expires_at IS NULL OR expires_at > NOW())
     ),
     selected AS (
       SELECT id
       FROM ordered
       WHERE coins_before < $2
     )
     SELECT bg.*, $1::text AS user_id
     FROM balance_grants bg
     JOIN selected ON selected.id = bg.id
     ORDER BY bg.expires_at ASC NULLS LAST, bg.created_at ASC, bg.id ASC
     FOR UPDATE OF bg`,
    [userId, chargeCoins],
  );
  return (rows as BalanceGrantRow[]).map(normalizeBalanceGrantRow);
}

export interface DeductBalanceResult {
  bonusDeducted: number;
  purchasedDeducted: number;
  grantDeductions: Array<{ grantId: string; coins: number }>;
  balanceSource: 'purchased' | 'bonus' | 'mixed' | null;
}

async function deductAvailableBonus(
  client: pg.PoolClient,
  userId: string,
  chargeCoins: number,
): Promise<{
  bonusDeducted: number;
  remainingChargeCoins: number;
  grantDeductions: Array<{ grantId: string; coins: number }>;
}> {
  let bonusLeft = roundCoinsToCents(Math.max(0, chargeCoins));
  const grantDeductions: Array<{ grantId: string; coins: number }> = [];

  const batches = await getAvailableBonusBatches(client, userId, bonusLeft);
  for (const batch of batches) {
    if (bonusLeft <= 0) break;
    const toDeduct = roundCoinsToCents(
      Math.min(batch.remaining_coins, bonusLeft),
    );
    if (toDeduct <= 0) continue;
    await client.query(
      `UPDATE balance_grants
       SET remaining_coins = remaining_coins - $1,
           status = CASE WHEN remaining_coins - $1 <= 0 THEN 'exhausted' ELSE status END,
           updated_at = NOW()
       WHERE id = $2`,
      [toDeduct, batch.id],
    );
    grantDeductions.push({ grantId: batch.id, coins: toDeduct });
    bonusLeft = roundCoinsToCents(bonusLeft - toDeduct);
  }

  return {
    bonusDeducted: roundCoinsToCents(Math.max(0, chargeCoins) - bonusLeft),
    remainingChargeCoins: bonusLeft,
    grantDeductions,
  };
}

export async function deductModelChargeCoinsAllowDebt(
  client: pg.PoolClient,
  user: User,
  chargeCoins: number,
): Promise<DeductBalanceResult> {
  if (chargeCoins <= 0) {
    return {
      bonusDeducted: 0,
      purchasedDeducted: 0,
      grantDeductions: [],
      balanceSource: null,
    };
  }

  const { bonusDeducted, remainingChargeCoins, grantDeductions } =
    await deductAvailableBonus(client, user.id, chargeCoins);
  const purchasedDeducted = remainingChargeCoins;

  if (purchasedDeducted > 0)
    await client.query(
      'UPDATE wallets SET purchased_coins=purchased_coins-$1 WHERE user_id=$2',
      [purchasedDeducted, user.id],
    );

  let balanceSource: DeductBalanceResult['balanceSource'];
  if (bonusDeducted > 0 && purchasedDeducted > 0) balanceSource = 'mixed';
  else if (bonusDeducted > 0) balanceSource = 'bonus';
  else if (purchasedDeducted > 0) balanceSource = 'purchased';
  else balanceSource = null;

  return {
    bonusDeducted,
    purchasedDeducted,
    grantDeductions,
    balanceSource,
  };
}

export async function grantBonusBalance(input: {
  userId: string;
  source: BalanceGrantSource | string;
  amountCoins: number;
  expiresAt?: string | null;
  note?: string | null;
  grantedBy?: string | null;
}): Promise<{ user: User; grantId: string }> {
  if (input.amountCoins <= 0) {
    throw new Error('赠送积分必须为正');
  }
  const grantId = `bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const user = await getUserByIdUsing(client, input.userId, {
      forUpdate: true,
    });
    if (!user) throw new Error('用户不存在');
    await expireLockedGrants(client, input.userId);
    await client.query(
      `INSERT INTO balance_grants
         (id, wallet_id, source, granted_by, amount_coins, remaining_coins,
          note, expires_at, status, created_at, updated_at)
       VALUES ($1, (SELECT id FROM wallets WHERE user_id=$2), $3, $4, $5, $5, $6, $7, 'active', NOW(), NOW())`,
      [
        grantId,
        input.userId,
        input.source,
        input.grantedBy ?? null,
        input.amountCoins,
        input.note ?? null,
        input.expiresAt ?? null,
      ],
    );

    await insertWalletTransaction(client, {
      userId: input.userId,
      kind: 'bonus_grant',
      amountCoins: input.amountCoins,
      balanceSource: 'bonus',
      balanceGrantId: grantId,
      note: input.note ?? `赠送积分（${input.source}）`,
      metadata: {
        source: input.source,
        grantedBy: input.grantedBy ?? null,
        expiresAt: input.expiresAt ?? null,
      },
    });

    const updated = await getUserByIdUsing(client, input.userId);
    if (!updated) throw new Error('用户不存在');
    await client.query('COMMIT');
    return { user: updated, grantId };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function expireLockedGrants(
  client: pg.PoolClient,
  userId: string,
) {
  const { rows } = await client.query(
    `SELECT *, $1::text AS user_id FROM balance_grants
       WHERE wallet_id=(SELECT id FROM wallets WHERE user_id=$1)
         AND status = 'active'
         AND remaining_coins > 0
         AND expires_at IS NOT NULL
         AND expires_at <= now()
       ORDER BY expires_at ASC, created_at ASC
       FOR UPDATE`,
    [userId],
  );
  const batches = (rows as BalanceGrantRow[]).map(normalizeBalanceGrantRow);
  const totalCoinsExpired = roundCoinsToCents(
    batches.reduce((sum, batch) => sum + batch.remaining_coins, 0),
  );
  if (batches.length === 0 || totalCoinsExpired <= 0) {
    return { expired: 0, totalCoinsExpired: 0 };
  }

  const grantIds = batches.map((batch) => batch.id);
  await client.query(
    `UPDATE balance_grants
       SET status = 'expired',
           remaining_coins = 0,
           updated_at = NOW()
       WHERE id = ANY($1::text[])`,
    [grantIds],
  );
  for (const batch of batches) {
    await insertWalletTransaction(client, {
      userId,
      kind: 'bonus_expire',
      amountCoins: -batch.remaining_coins,
      balanceSource: 'bonus',
      balanceGrantId: batch.id,
      note: `赠送积分过期（批次 ${batch.id}）`,
      metadata: {
        batch_source: batch.source,
        expires_at: batch.expires_at,
        original_amount: batch.amount_coins,
        source: 'user_wallet_sync',
      },
    });
  }

  return { expired: batches.length, totalCoinsExpired };
}

export async function pendingExposure(
  client: pg.PoolClient,
  userId: string,
  excluding?: string,
) {
  const {
    rows: [row],
  } = await client.query(
    `SELECT coalesce(sum(held),0)::float8 AS held,count(*)::int active
  FROM turn_charges WHERE wallet_id=(SELECT id FROM wallets WHERE user_id=$1) AND charge_state='pending' AND ($2::text IS NULL OR request_id<>$2)`,
    [userId, excluding ?? null],
  );
  return row as { held: number; active: number };
}

export async function getBalanceGrantsByUserId(
  userId: string,
  opts?: { includeExhausted?: boolean; limit?: number },
): Promise<BalanceGrantRow[]> {
  const where: string[] = [
    'wallet_id=(SELECT id FROM wallets WHERE user_id=$1)',
  ];
  if (!opts?.includeExhausted) {
    where.push(
      `status = 'active' AND (expires_at IS NULL OR expires_at>now())`,
    );
  }
  const { rows } = await getDbPool().query(
    `SELECT *, $1::text AS user_id FROM balance_grants
     WHERE ${where.join(' AND ')}
     ORDER BY created_at DESC
     LIMIT $2`,
    [userId, Math.min(opts?.limit ?? 50, 200)],
  );
  return (rows as BalanceGrantRow[]).map(normalizeBalanceGrantRow);
}

export async function adjustUserPurchasedBalance(
  userId: string,
  amountCoins: number,
  note?: string | null,
): Promise<User> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const user = await getUserByIdUsing(client, userId, {
      forUpdate: true,
    });
    if (!user) {
      throw new Error('用户不存在');
    }

    await expireLockedGrants(client, userId);
    const nextPurchased = roundCoinsToCents(user.purchased_coins + amountCoins);
    if (amountCoins < 0) {
      const { held } = await pendingExposure(client, userId);
      if (held > 0 && nextPurchased < held)
        throw new Error('仍有对话费用待结算，请在结算后再调减余额。');
    }

    await client.query(
      `UPDATE wallets
       SET purchased_coins = $1
       WHERE user_id = $2`,
      [nextPurchased, userId],
    );

    await insertWalletTransaction(client, {
      userId,
      kind: amountCoins >= 0 ? 'manual_topup' : 'manual_adjustment',
      amountCoins,
      balanceSource: 'purchased',
      note: note ?? null,
      metadata: { source: 'admin' },
    });

    await client.query('COMMIT');
    return { ...user, purchased_coins: nextPurchased };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
