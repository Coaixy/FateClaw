import { it, expect } from 'vitest';
import {
  reserveMemoryBudget,
  settleMemoryBudget,
} from '#modules/memory/budget';
import { DEFAULT_MEMORY_RUNTIME_POLICY } from '@fateclaw/contracts/memory';
import { isolatedDatabase } from '../isolated-db.js';
import {
  deleteUser,
  getUserById,
  grantBonusBalance,
  adjustUserPurchasedBalance,
} from '#infrastructure/db';
import { settleTurnCharge } from '#infrastructure/repositories/model-billing-repository';
import {
  getRechargeOrderByTradeId,
  getRechargeOrderByTradeIdForUser,
  insertRechargeOrder,
  markRechargeOrderPaymentCreated,
  settleRechargeOrderPaid,
} from '#infrastructure/repositories/recharge-repository';

isolatedDatabase('wallet ownership and account closure', (db) => {
  async function setup(id: string) {
    await db().query(`INSERT INTO users(id,created_at) VALUES ($1,now())`, [
      id,
    ]);
    await insertRechargeOrder({
      id,
      userId: id,
      tradeId: id,
      payType: 'alipay',
      amountCoins: 12.34,
      metadata: { private: 'synthetic' },
    });
    await markRechargeOrderPaymentCreated({
      tradeId: id,
      payUrl: 'https://example.invalid/private',
    });
  }
  it('settles an abandoned memory reservation conservatively before removing its owner', async () => {
    await db().query(
      "INSERT INTO users(id,created_at) VALUES ('memory-user',now())",
    );
    const reservation = await reserveMemoryBudget({
      ownerUserId: 'memory-user',
      purpose: 'memory.extract',
      tokens: 80,
      policy: DEFAULT_MEMORY_RUNTIME_POLICY,
    });
    await deleteUser('memory-user');
    await settleMemoryBudget(reservation, {
      purpose: 'memory.extract',
      modelConfigId: 'test',
      model: 'test',
      usage: { inputTokens: 10, outputTokens: 5 },
      durationMs: 10,
    });
    expect(
      (
        await db().query(
          'SELECT reserved_tokens::int,used_tokens::int,calls FROM memory_daily_budgets WHERE day=$1',
          [reservation.day],
        )
      ).rows,
    ).toEqual([{ reserved_tokens: 0, used_tokens: 80, calls: 1 }]);
    expect(
      (
        await db().query(
          "SELECT id FROM memory_calls WHERE owner_user_id='memory-user'",
        )
      ).rowCount,
    ).toBe(0);
  });

  it('credits simultaneous callbacks exactly once, preserves cash and adjustment evidence, and scrubs personal details', async () => {
    await setup('paid');
    const notify = () =>
      settleRechargeOrderPaid({
        tradeId: 'paid',
        providerTradeId: 'provider-1',
        notifyPayload: { private: 'synthetic' },
      });
    const result = await Promise.all(Array.from({ length: 6 }, notify));
    expect(result.every((r) => r.credit_status === 'credited')).toBe(true);
    expect((await getUserById('paid'))?.purchased_coins).toBe(12.34);
    expect(
      (
        await db().query(
          `SELECT id FROM wallet_transactions WHERE request_id='paid'`,
        )
      ).rowCount,
    ).toBe(1);
    expect(
      await getRechargeOrderByTradeIdForUser('someone', 'paid'),
    ).toBeUndefined();
    await adjustUserPurchasedBalance('paid', -0.5, 'private');
    await deleteUser('paid');
    expect(await getRechargeOrderByTradeId('paid')).toMatchObject({
      user_id: null,
      amount_coins: 12.34,
      pay_url: null,
      metadata: null,
      status: 'paid',
      credit_status: 'credited',
      provider_trade_id: 'provider-1',
    });
    expect((await notify()).user_id).toBeNull();
    expect(
      (
        await db().query(
          `SELECT amount_coins::float8,note,metadata FROM wallet_transactions WHERE kind='manual_adjustment' AND wallet_id=(SELECT wallet_id FROM recharge_orders WHERE id='paid')`,
        )
      ).rows,
    ).toEqual([{ amount_coins: -0.5, note: null, metadata: {} }]);
    expect(
      (
        await db().query(
          `SELECT note,metadata FROM wallet_transactions WHERE request_id='paid'`,
        )
      ).rows,
    ).toEqual([{ note: null, metadata: {} }]);
  });
  it('keeps concurrent late callbacks with the closed wallet even if the login identifier is reused', async () => {
    await setup('late');
    await deleteUser('late');
    await db().query(`INSERT INTO users(id,created_at) VALUES ('late',now())`);
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        settleRechargeOrderPaid({
          tradeId: 'late',
          providerTradeId: 'provider-2',
          notifyPayload: { name: 'private' },
        }),
      ),
    );
    for (const order of results)
      expect(order).toMatchObject({
        user_id: null,
        status: 'paid',
        credit_status: 'reconciliation_required',
        metadata: null,
        pay_url: null,
      });
    expect((await getUserById('late'))?.purchased_coins).toBe(0);
    expect(
      (
        await db().query(
          `select id from wallet_transactions where request_id='late'`,
        )
      ).rowCount,
    ).toBe(0);
    await expect(
      markRechargeOrderPaymentCreated({
        tradeId: 'late',
        payUrl: 'https://example.invalid/late',
      }),
    ).rejects.toThrow();
  });
  it('rolls back closure for pending charges, then retains only anonymous financial evidence', async () => {
    await setup('pending');
    await adjustUserPurchasedBalance('pending', 5, 'private');
    await grantBonusBalance({
      userId: 'pending',
      source: 'admin',
      amountCoins: 2,
      note: 'private',
      grantedBy: 'operator',
    });
    await db()
      .query(`insert into turn_charges(request_id,wallet_id,model_config_id,input_rate,output_rate)
     select 'owned',id,'model',3,4 from wallets where user_id='pending'`);
    await expect(deleteUser('pending')).rejects.toMatchObject({
      statusCode: 409,
    });
    expect((await getUserById('pending'))?.purchased_coins).toBe(5);
    await db().query(
      `update turn_charges set received_at=now(),input_tokens=1000000,output_tokens=0 where request_id='owned'`,
    );
    expect((await settleTurnCharge('owned'))?.actualChargeCoins).toBe(3);
    await deleteUser('pending');
    expect(await getUserById('pending')).toBeUndefined();
    expect(
      (
        await db()
          .query(`SELECT b.actual_charge_coins::float8,w.user_id,w.purchased_coins::float8,w.closed_at IS NOT NULL AS closed,t.note,t.metadata
     FROM turn_charges b JOIN wallets w ON w.id=b.wallet_id JOIN wallet_transactions t USING(request_id) WHERE request_id='owned'`)
      ).rows,
    ).toMatchObject([
      {
        actual_charge_coins: 3,
        user_id: null,
        purchased_coins: 4,
        closed: true,
        note: null,
        metadata: { purchasedDeducted: 1, bonusDeducted: 2 },
      },
    ]);
    expect(
      (await db().query(`SELECT granted_by,note FROM balance_grants`)).rows,
    ).toEqual([{ granted_by: null, note: null }]);
    expect(await settleTurnCharge('owned')).toBeNull();
  });
  it('serializes deletion before an arriving payment without a user/order lock inversion', async () => {
    await db().query(
      "INSERT INTO users(id,phone,created_at) VALUES('review-delete-race','13000000008',now())",
    );
    await db().query(
      "INSERT INTO recharge_orders(id,wallet_id,trade_id,pay_type,amount_coins) VALUES('race-order',(SELECT id FROM wallets WHERE user_id='review-delete-race'),'race-order','alipay',1)",
    );
    const blocker = await db().connect();
    const waitForBlocked = async (count: number) => {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const result = await db().query(
          "SELECT count(*)::integer AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
        );
        if (result.rows[0].count >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('Expected synthetic lock wait was not observed');
    };
    let operations: Promise<unknown> | undefined;
    try {
      await blocker.query('BEGIN');
      await blocker.query(
        "SELECT id FROM users WHERE id='review-delete-race' FOR UPDATE",
      );
      const deletion = deleteUser('review-delete-race');
      await waitForBlocked(1);
      const payment = settleRechargeOrderPaid({ tradeId: 'race-order' });
      operations = Promise.all([deletion, payment]);
      await waitForBlocked(2);
      await blocker.query('COMMIT');
      await operations;
      expect(
        (
          await db().query(
            "SELECT user_id,status,credit_status FROM recharge_orders r JOIN wallets w ON w.id=r.wallet_id WHERE r.id='race-order'",
          )
        ).rows[0],
      ).toEqual({
        user_id: null,
        status: 'paid',
        credit_status: 'reconciliation_required',
      });
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      await operations;
    }
  });
});
