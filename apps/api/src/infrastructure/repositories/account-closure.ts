import type pg from 'pg';

export class AccountClosureConflict extends Error {
  readonly statusCode = 409;
}

export async function detachBillingAccount(db: pg.PoolClient, userId: string) {
  const {
    rows: [wallet],
  } = await db.query('SELECT id FROM wallets WHERE user_id=$1 FOR UPDATE', [
    userId,
  ]);
  if (!wallet) return;
  const unsettled = await db.query(
    `SELECT 1 WHERE EXISTS (
    SELECT FROM turn_charges WHERE wallet_id=$1 AND charge_state='pending'
  ) OR EXISTS(SELECT FROM turns WHERE owner_user_id=$2 AND state<>'completed')`,
    [wallet.id, userId],
  );
  if (unsettled.rowCount)
    throw new AccountClosureConflict(
      '该用户仍有正在处理的对话或待结算费用，请结清后再注销。',
    );
  await db.query(
    `UPDATE wallet_transactions SET note=NULL,
    metadata=jsonb_strip_nulls(jsonb_build_object('purchasedDeducted',metadata->'purchasedDeducted',
     'bonusDeducted',metadata->'bonusDeducted','grantDeductions',metadata->'grantDeductions'))
    WHERE wallet_id=$1`,
    [wallet.id],
  );
  await db.query(
    'UPDATE balance_grants SET note=NULL,granted_by=NULL WHERE wallet_id=$1',
    [wallet.id],
  );
  await db.query(
    'UPDATE recharge_orders SET pay_url=NULL,metadata=NULL WHERE wallet_id=$1',
    [wallet.id],
  );
  // A background model request that is still in flight must not strand
  // reserved tokens when its owner disappears.
  await db.query(
    `WITH closed AS (
     DELETE FROM memory_calls WHERE owner_user_id=$1 AND state='pending' RETURNING day,reserved_tokens
    ), charges AS (SELECT day,sum(reserved_tokens) AS tokens FROM closed GROUP BY day)
    UPDATE memory_daily_budgets b SET reserved_tokens=b.reserved_tokens-c.tokens,used_tokens=b.used_tokens+c.tokens
    FROM charges c WHERE c.day=b.day`,
    [userId],
  );
  await db.query(
    `UPDATE chart_saves SET user_id=NULL,version_id=NULL,destination='expired',session_id=NULL,request_message_id=NULL,result_message_id=NULL WHERE user_id=$1`,
    [userId],
  );
  await db.query(
    'UPDATE wallets SET user_id=NULL,closed_at=clock_timestamp() WHERE id=$1',
    [wallet.id],
  );
}
