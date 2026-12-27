import type pg from 'pg';

export class AccountClosureConflict extends Error {
  readonly statusCode = 409;
}

// The user's row is locked by the caller. Keep the same amounts, dates, grant IDs,
// order links and request receipts. Remove identifying notes and unstructured fields.
export async function detachBillingAccount(db: pg.PoolClient, userId: string) {
  const unsettled = await db.query(
    `SELECT 1 WHERE EXISTS (
    SELECT FROM billing_request_reservations WHERE user_id=$1 AND (charge_state='pending' OR hold_state='held')
  ) OR EXISTS (
    SELECT FROM agent_requests WHERE owner_user_id=$1 AND state IN ('queued','dispatched','running','result_ready')
      AND (engine='shared' OR runtime->>'poolKey'='official' OR runtime->>'billingMode'='metered')
  ) OR EXISTS (SELECT FROM users WHERE id=$1 AND reserved_coins>0)`,
    [userId],
  );
  if (unsettled.rowCount)
    throw new AccountClosureConflict(
      '该用户仍有正在处理的对话或待结算费用，请结清后再注销。',
    );

  // An author's unpublished work must never become a site skill automatically.
  // Ask the owner to choose an independent revision before retiring the original.
  const published = await db.query(
    `SELECT s.id FROM user_custom_skills s WHERE s.user_id=$1 FOR UPDATE`,
    [userId],
  );
  if (
    published.rowCount &&
    (
      await db.query(
        `SELECT FROM platform_skill_releases p
    JOIN user_custom_skills s ON p.skill_id=s.id WHERE s.user_id=$1 LIMIT 1`,
        [userId],
      )
    ).rowCount
  )
    throw new AccountClosureConflict(
      '该用户名下有正在使用的解读技能，请先另存站点副本并撤下原件。',
    );
  const {
    rows: [account],
  } = await db.query(
    `INSERT INTO closed_billing_accounts(purchased_coins,bonus_coins,reserved_coins)
    SELECT purchased_coins,bonus_coins,reserved_coins FROM users WHERE id=$1 AND (
      purchased_coins<>0 OR bonus_coins<>0 OR
      EXISTS(SELECT FROM wallet_transactions WHERE user_id=$1) OR
      EXISTS(SELECT FROM billing_request_reservations WHERE user_id=$1) OR
      EXISTS(SELECT FROM balance_grants WHERE user_id=$1) OR
      EXISTS(SELECT FROM recharge_orders WHERE user_id=$1) OR
      EXISTS(SELECT FROM monthly_billing_state WHERE user_id=$1)
    ) RETURNING id`,
    [userId],
  );
  if (!account) return;
  const params = [userId, account.id];
  await db.query(
    `UPDATE wallet_transactions SET user_id=NULL,closed_account_id=$2,note=NULL,
    metadata=(SELECT jsonb_object_agg(key,value) FROM jsonb_each(CASE WHEN jsonb_typeof(metadata)='object' THEN metadata ELSE '{}' END)
      WHERE key IN ('requestTokens','requestCostCoins','rawRequestCostCoins','previousChargeCoins','nextChargeCoins','rawChargeCoins','actualChargeCoins','bonusDeducted','purchasedDeducted','grantDeductions','tradeId','trade_id','totalTokens','modelConfigId','yearMonth'))
    WHERE user_id=$1`,
    params,
  );
  await db.query(
    `UPDATE billing_request_reservations SET user_id=NULL,closed_account_id=$2,note=NULL,
    metadata=jsonb_strip_nulls(jsonb_build_object('source',metadata->'source','billingMode',metadata->'billingMode',
      'inputTokenPricePerMillionCoins',metadata->'inputTokenPricePerMillionCoins',
      'outputTokenPricePerMillionCoins',metadata->'outputTokenPricePerMillionCoins',
      'metered',metadata ? 'wallet','usageReceipt',metadata->'usageReceipt'))
    WHERE user_id=$1`,
    params,
  );
  await db.query(
    'UPDATE monthly_billing_state SET user_id=NULL,closed_account_id=$2 WHERE user_id=$1',
    params,
  );
  await db.query(
    'UPDATE balance_grants SET user_id=NULL,closed_account_id=$2,note=NULL,granted_by=NULL WHERE user_id=$1',
    params,
  );
  await db.query(
    'UPDATE recharge_orders SET user_id=NULL,closed_account_id=$2,pay_url=NULL WHERE user_id=$1',
    params,
  );
}
