import { it, expect } from 'vitest';
import { isolatedDatabase } from '../isolated-db.js';
import {
  getBillingOverview,
  getBillingDailyUsage,
} from '#modules/billing/billing-service';
import { getMonthlyMeteredBillingSummariesByUserIds } from '#modules/billing/plans';
import { MAX_OVERDRAFT_COINS } from '#infrastructure/config';
import {
  getUserById,
  grantBonusBalance,
  getBalanceGrantsByUserId,
  adjustUserPurchasedBalance,
  getAdminGlobalStats,
  listWalletTransactionsForAdmin,
  getRechargePaymentConfig,
  updateRechargePaymentConfig,
  insertRechargeOrder,
  settleRechargeOrderPaid,
  getRechargeStatsByUserId,
  listRechargeOrdersForAdmin,
} from '#infrastructure/db';
import {
  listTurnCharges,
  settleTurnCharge,
} from '#infrastructure/repositories/model-billing-repository';
import { runBillingSweepOnce } from '#runtime/billing-sweeper';
import { incrementDailyTokens } from '#infrastructure/daily-usage';
import {
  getAdminRechargePaymentConfig,
  getRechargeStatsForUser,
  updateAdminRechargePaymentConfig,
} from '#modules/billing/recharge-service';

isolatedDatabase(
  'payment settings with write-only merchant credentials',
  (db) => {
    it('keeps omitted keys on edits, rejects incomplete changes, and only sends limits to the wallet', async () => {
      const urls = {
        notifyUrl: 'https://api.example.test/notify',
        returnUrl: 'https://www.example.test/return',
      };
      const settings = {
        enabled: true,
        min_coins: '1.25',
        max_coins: '35.00',
        epay_url_prefix: 'https://pay.example.test/',
        epay_platform_id: 123,
        epay_platform_public_key: 'platform-public',
      };
      const save = (
        fields: Partial<Parameters<typeof updateAdminRechargePaymentConfig>[0]>,
      ) => updateAdminRechargePaymentConfig({ ...settings, ...fields }, urls);
      expect(await save({})).toMatchObject({ ok: false, statusCode: 400 });
      const saved = await save({
        epay_merchant_key: 'secret-query',
        epay_merchant_private_key: 'secret-signing',
      });
      const view = await getAdminRechargePaymentConfig(urls);
      expect(saved).toEqual({ ok: true, data: view });
      expect(view).toMatchObject({
        has_merchant_key: true,
        has_merchant_private_key: true,
      });
      expect(view).not.toHaveProperty('epay_merchant_key');
      expect(view).not.toHaveProperty('epay_merchant_private_key');
      expect(JSON.stringify(view)).not.toContain('secret-');
      expect(await save({ max_coins: '40.50' })).toMatchObject({ ok: true });
      expect(await getRechargePaymentConfig()).toMatchObject({
        max_coins: '40.50',
        epay_merchant_key: 'secret-query',
        epay_merchant_private_key: 'secret-signing',
      });
      expect(await save({ epay_merchant_key: 'new-query' })).toMatchObject({
        ok: true,
      });
      expect(await save({ epay_platform_id: 456 })).toMatchObject({
        ok: false,
        statusCode: 400,
      });
      expect(
        await save({ epay_url_prefix: 'https://other.example.test/' }),
      ).toMatchObject({ ok: false, statusCode: 400 });
      expect(await getRechargePaymentConfig()).toMatchObject({
        epay_platform_id: 123,
        epay_url_prefix: settings.epay_url_prefix,
        epay_merchant_key: 'new-query',
        epay_merchant_private_key: 'secret-signing',
      });
      await db().query(
        "INSERT INTO users(id,created_at) VALUES('wallet-reader',now())",
      );
      expect(await getRechargeStatsForUser('wallet-reader')).toEqual({
        ok: true,
        data: {
          total_paid_orders: 0,
          total_recharge_coins: 0,
          last_paid_at: null,
          limits: { min_coins: 1.25, max_coins: 35 },
        },
      });
      expect(await save({ enabled: false })).toMatchObject({ ok: true });
      expect(await getRechargeStatsForUser('wallet-reader')).toMatchObject({
        ok: true,
        data: { limits: null },
      });
    });
  },
);

isolatedDatabase('metered wallet and receipt recovery', (db) => {
  const signup = async (id: string) =>
    db().query('insert into users(id,created_at) values($1,now())', [id]);
  const receipt = async (
    user: string,
    id: string,
    cost: number,
    hold = 0,
    max: number | null = null,
    waived = false,
  ) => {
    await db().query(
      `INSERT INTO turn_charges(request_id,wallet_id,model_config_id,input_rate,output_rate,input_tokens,output_tokens,
       held,max_charge_coins,received_at,waived)
       SELECT $2,id,'test',1,2,$3,0,$4,$5,now()-interval '10 minutes',$6 FROM wallets WHERE user_id=$1`,
      [user, id, cost * 1000000, hold, max, waived],
    );
  };
  it('updates payment settings independently of orders and filters both admin and user views by wallet', async () => {
    expect((await getRechargePaymentConfig()).enabled).toBe(false);
    expect(
      await updateRechargePaymentConfig({
        enabled: false,
        minCoins: '1.25',
        maxCoins: '50.00',
        epayPlatformId: null,
        epayUrlPrefix: '',
        epayMerchantPrivateKey: '',
        epayPlatformPublicKey: '',
        epayMerchantKey: '',
        notifyUrl: '',
        returnUrl: '',
      }),
    ).toMatchObject({ min_coins: '1.25' });
    expect((await getRechargePaymentConfig()).max_coins).toBe('50.00');
    for (const id of ['pay-a', 'pay-b']) {
      await signup(id);
      await insertRechargeOrder({
        id,
        userId: id,
        tradeId: id,
        amountCoins: 3.4,
        payType: 'wechat',
      });
    }
    await settleRechargeOrderPaid({
      tradeId: 'pay-a',
      providerTradeId: 'receipt-a',
    });
    await expect(
      settleRechargeOrderPaid({
        tradeId: 'pay-b',
        providerTradeId: 'receipt-a',
      }),
    ).rejects.toMatchObject({ code: '23505' });
    expect(await getRechargeStatsByUserId('pay-a')).toMatchObject({
      total_paid_orders: 1,
      total_recharge_coins: 3.4,
    });
    expect(await getRechargeStatsByUserId('pay-b')).toMatchObject({
      total_paid_orders: 0,
      total_recharge_coins: 0,
    });
    expect(
      await listRechargeOrdersForAdmin({
        userId: 'pay-a',
        status: 'paid',
        payType: 'wechat',
      }),
    ).toMatchObject({
      orders: [{ user_id: 'pay-a', amount_coins: 3.4 }],
      total: 1,
    });
    expect(
      await listWalletTransactionsForAdmin({
        userId: 'pay-a',
        kind: 'recharge_topup',
      }),
    ).toMatchObject({
      transactions: [{ user_id: 'pay-a', amount_coins: 3.4 }],
      total: 1,
    });
    expect(await getAdminGlobalStats()).toMatchObject({
      total_users: 2,
      paid_recharge_users: 1,
      total_recharge_coins: 3.4,
      total_purchased_coins: 3.4,
    });
  });
  it('spends expiring batches first and charges one rounded receipt across concurrent delivery and recovery', async () => {
    const userId = 'mixed';
    await signup(userId);
    await adjustUserPurchasedBalance(userId, 10);
    const give = (amountCoins: number, expiresAt?: string) =>
      grantBonusBalance({ userId, source: 'admin', amountCoins, expiresAt });
    const lasting = await give(2);
    const sooner = await give(3, new Date(Date.now() + 100000).toISOString());
    await give(10, new Date(Date.now() - 100000).toISOString());
    expect(await getBillingOverview(userId)).toMatchObject({
      ok: true,
      data: { available_coins: 15, bonus_coins: 5 },
    });
    await receipt(userId, 'first', 4.125, 5);
    expect((await getUserById(userId))?.reserved_coins).toBe(5);
    await Promise.all([
      runBillingSweepOnce(),
      runBillingSweepOnce(),
      settleTurnCharge('first'),
    ]);
    expect(await settleTurnCharge('first')).toEqual({
      actualChargeCoins: 4.13,
      rawChargeCoins: 4.13,
    });
    const grants = await getBalanceGrantsByUserId(userId, {
      includeExhausted: true,
    });
    expect(grants.find((x) => x.id === sooner.grantId)).toMatchObject({
      status: 'exhausted',
      remaining_coins: 0,
    });
    expect(grants.find((x) => x.id === lasting.grantId)?.remaining_coins).toBe(
      0.87,
    );
    expect(grants.filter((x) => x.status === 'expired')).toHaveLength(1);
    expect(
      await listWalletTransactionsForAdmin({ kind: 'overage_charge', userId }),
    ).toMatchObject({ total: 1, transactions: [{ amount_coins: -4.13 }] });
    expect(await getBillingDailyUsage(userId)).toMatchObject({
      data: [{ official_model_charge_coins: 4.13 }],
    });
    await incrementDailyTokens(
      userId,
      new Date().toISOString().slice(0, 10),
      4125000,
      0,
    );
    const monthly = await getMonthlyMeteredBillingSummariesByUserIds([
      userId,
      'pay-b',
    ]);
    expect(monthly.get(userId)).toEqual({
      chargedCoins: 4.13,
      usedTokens: 4125000,
    });
    expect(monthly.get('pay-b')).toEqual({ chargedCoins: 0, usedTokens: 0 });
  });
  it('preserves unknown usage and other holds, applies the overdraft cap, and never charges a waived receipt', async () => {
    const userId = 'recover';
    await signup(userId);
    await adjustUserPurchasedBalance(userId, 3);
    await db()
      .query(`INSERT INTO turn_charges(request_id,wallet_id,model_config_id,input_rate,output_rate,held,created_at)
      SELECT 'unknown',id,'test',1,1,2,now()-interval '1 day' FROM wallets WHERE user_id='recover'`);
    await receipt(userId, 'overdraft', MAX_OVERDRAFT_COINS + 100);
    await runBillingSweepOnce();
    expect(await settleTurnCharge('unknown')).toBeNull();
    expect((await getUserById(userId))?.purchased_coins).toBe(
      2 - MAX_OVERDRAFT_COINS,
    );
    expect(
      await listTurnCharges({ user_id: userId, charge_state: 'pending' }),
    ).toMatchObject({
      charges: [{ request_id: 'unknown', held: 2 }],
      total: 1,
    });
    await receipt(userId, 'waived', 3, 0, null, true);
    expect((await settleTurnCharge('waived'))?.actualChargeCoins).toBe(0);
    expect(
      (await listWalletTransactionsForAdmin({ kind: 'overage_charge', userId }))
        .total,
    ).toBe(1);
  });
  it('rolls back the debit if the ledger cannot be written and recovers using the stored price and cap', async () => {
    await signup('rollback');
    await adjustUserPurchasedBalance('rollback', 12);
    await receipt('rollback', 'retry', 8, 1, 1.22);
    await db().query(
      `ALTER TABLE wallet_transactions ADD CONSTRAINT forced_failure CHECK(request_id<>'retry')`,
    );
    try {
      await expect(settleTurnCharge('retry')).rejects.toMatchObject({
        code: '23514',
      });
      expect(await getUserById('rollback')).toMatchObject({
        purchased_coins: 12,
        reserved_coins: 1,
      });
    } finally {
      await db().query(
        'ALTER TABLE wallet_transactions DROP CONSTRAINT forced_failure',
      );
    }
    await runBillingSweepOnce();
    expect(await settleTurnCharge('retry')).toEqual({
      actualChargeCoins: 1.22,
      rawChargeCoins: 8,
    });
    expect(await getUserById('rollback')).toMatchObject({
      purchased_coins: 10.78,
      reserved_coins: 0,
    });
  });
});
