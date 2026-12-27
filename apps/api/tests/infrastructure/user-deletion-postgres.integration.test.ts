import { settleRechargeOrderPaid } from '#infrastructure/repositories/recharge-repository';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ pool: null as pg.Pool | null }));
vi.mock('#infrastructure/env', () => ({ readEnvFile: () => ({}) }));
vi.mock('#infrastructure/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#infrastructure/config')>()),
  DATABASE_URL: 'postgresql://synthetic-disposable-client',
}));
vi.mock('#infrastructure/db-pool', () => ({
  getDbPool: () => state.pool,
  initDbPool: () => state.pool,
  closeDbPool: async () => {
    await state.pool?.end();
  },
}));
vi.mock('#modules/skills/legacy-skill-import', () => ({
  importLegacySkillContent: async () => ({
    migrated: 0,
    missing: 0,
    mismatched: 0,
    invalid: 0,
  }),
}));

import { closeDatabase, deleteUser, initDatabase } from '#infrastructure/db';
import { createManualMemory } from '#modules/memory/service';

// Only the explicit disposable test server is used; workspace configuration is never read.
const connectionString = process.env.FATECLAW_TEST_BENEFIT_DATABASE_URL;
describe.skipIf(!connectionString)('user deletion with benefit records', () => {
  let admin: pg.Pool;
  const databaseName = `fateclaw_user_deletion_${randomUUID().replaceAll('-', '')}`;
  let created = false;

  beforeAll(async () => {
    admin = new pg.Pool({ connectionString, connectionTimeoutMillis: 5000 });
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    created = true;
    const url = new URL(connectionString!);
    url.pathname = `/${databaseName}`;
    state.pool = new pg.Pool({
      connectionString: url.toString(),
      connectionTimeoutMillis: 5000,
    });
    await initDatabase();
  }, 30000);

  afterAll(async () => {
    await closeDatabase();
    if (created) await admin.query(`DROP DATABASE "${databaseName}"`);
    await admin?.end();
  });

  it('does not write invitation or allowance state on the paid path', async () => {
    const db = state.pool!;
    await db.query(`INSERT INTO users(id,created_at) VALUES('paid-only',now());
        INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,amount_coins) VALUES ('order-only','paid-only','order-only','alipay',8);
        UPDATE recharge_orders SET status='paid',credit_status='credited' WHERE id='order-only'`);
    expect(
      (
        await db.query(
          "SELECT FROM registration_invite_accounts WHERE user_id='paid-only'",
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await db.query(
          "SELECT FROM pg_trigger WHERE tgname in ('registration_invite_recharge_qualification','benefit_execution_boundary')",
        )
      ).rowCount,
    ).toBe(0);
  });
  it('credits one payment once under concurrent delivery and preserves its closed-account receipt', async () => {
    const db = state.pool!;
    await db.query(`INSERT INTO users(id,created_at,purchased_coins) VALUES('notice-owner',now(),5);
     INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,amount_coins)
       VALUES('notice-id','notice-owner','notice-order','alipay',10)`);
    const settle = () =>
      settleRechargeOrderPaid({
        tradeId: 'notice-order',
        providerTradeId: 'test-transaction',
      });
    const replies = await Promise.all(Array.from({ length: 8 }, settle));
    expect(
      replies.every(
        (order) =>
          order.status === 'paid' && order.credit_status === 'credited',
      ),
    ).toBe(true);
    expect(
      (
        await db.query(
          "SELECT purchased_coins::float8 balance FROM users WHERE id='notice-owner'",
        )
      ).rows[0].balance,
    ).toBe(15);
    await deleteUser('notice-owner');
    expect((await settle()).credit_status).toBe('credited');
    const audit =
      await db.query(`SELECT o.credit_status,w.amount_coins::float8 amount,w.user_id
      FROM recharge_orders o JOIN wallet_transactions w USING(closed_account_id)
      WHERE o.id='notice-id' AND w.kind='recharge_topup'`);
    expect(audit.rows).toEqual([
      { credit_status: 'credited', amount: 10, user_id: null },
    ]);
  });

  it('marks payment received after closure for reconciliation without crediting a different owner', async () => {
    const db = state.pool!;
    await db.query(`INSERT INTO users(id,created_at,purchased_coins) VALUES('former-owner',now(),5);
      INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,amount_coins)
        VALUES('late-id','former-owner','late-order','alipay',10)`);
    await deleteUser('former-owner');
    const receipt = () =>
      settleRechargeOrderPaid({
        tradeId: 'late-order',
        providerTradeId: 'delayed-tx',
      });
    for (const row of await Promise.all([receipt(), receipt()]))
      expect(row).toMatchObject({
        status: 'paid',
        credit_status: 'reconciliation_required',
        user_id: null,
      });
    expect(
      (
        await db.query(
          "SELECT * FROM wallet_transactions WHERE request_id='late-order'",
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await db.query(
          "SELECT a.purchased_coins::float8 amount FROM closed_billing_accounts a JOIN recharge_orders o ON a.id=o.closed_account_id WHERE o.id='late-id'",
        )
      ).rows[0].amount,
    ).toBe(5);
  });

  it('keeps cash and settlement evidence after closure and rejects closing a pending wallet', async () => {
    const db = state.pool!;
    await db.query(`INSERT INTO users(id,created_at,purchased_coins) VALUES('closed',now(),9);
       INSERT INTO billing_request_reservations(request_id,user_id,year_month,reserved_coins,hold_state,charge_state,metadata) VALUES('receipt','closed','2026-12',0,'none','pending','{"wallet":{}}');
       INSERT INTO wallet_transactions(id,user_id,kind,amount_coins,request_id,note) VALUES('tx','closed','overage_charge',-1,'receipt','remove me');
       INSERT INTO recharge_orders(id,user_id,trade_id,pay_type,amount_coins) VALUES ('closed-order','closed','closed-order','alipay',10)`);
    await expect(deleteUser('closed')).rejects.toMatchObject({
      statusCode: 409,
    });
    await db.query(
      "UPDATE billing_request_reservations SET charge_state='charged',actual_charge_coins=1 WHERE request_id='receipt'",
    );
    await deleteUser('closed');
    expect(
      (
        await db.query(`SELECT w.user_id,w.note,w.amount_coins::int amount,a.purchased_coins::int balance,
      b.actual_charge_coins::int billed FROM wallet_transactions w JOIN billing_request_reservations b USING(request_id,closed_account_id)
       JOIN closed_billing_accounts a ON a.id=w.closed_account_id JOIN recharge_orders o ON o.closed_account_id=a.id WHERE w.id='tx'`)
      ).rows,
    ).toEqual([
      { user_id: null, note: null, amount: -1, balance: 9, billed: 1 },
    ]);
  });

  it('deletes users who only saved an official preference while the benefit pool is disabled', async () => {
    await state.pool!.query(
      "INSERT INTO users(id,phone,created_at) VALUES('preference-user','13000000001',now())",
    );
    await state.pool!.query(
      "INSERT INTO user_model_preferences(user_id,pool_key) VALUES('preference-user','official')",
    );
    expect(
      (
        await state.pool!.query(
          "SELECT enabled FROM official_model_pool_settings WHERE id='benefit'",
        )
      ).rows[0].enabled,
    ).toBe(false);

    await deleteUser('preference-user');

    expect(
      (
        await state.pool!.query(
          "SELECT 1 FROM users WHERE id='preference-user'",
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await state.pool!.query(
          "SELECT 1 FROM user_model_preferences WHERE user_id='preference-user'",
        )
      ).rowCount,
    ).toBe(0);
  });

  it('deletes a client and its memory dependency graph without affecting the owner memory', async () => {
    await state.pool!.query(
      "INSERT INTO users(id,phone,created_at) VALUES('client-owner','13000000009',now()); INSERT INTO client_profiles(id,user_id,name) VALUES('removable-client','client-owner','Synthetic client')",
    );
    const retained = await createManualMemory('client-owner', {
      content: 'Synthetic owner preference',
    });
    await createManualMemory('client-owner', {
      content: 'Synthetic client statement',
      subject_id: 'client:removable-client',
    });
    await state.pool!.query(
      "DELETE FROM client_profiles WHERE id='removable-client'",
    );
    expect(
      (
        await state.pool!.query(
          "SELECT 1 FROM memory_sources WHERE subject_id='client:removable-client'",
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await state.pool!.query('SELECT 1 FROM memory_items WHERE id=$1', [
          retained.id,
        ])
      ).rowCount,
    ).toBe(1);
  });

  it('removes personal free records while preserving other users, probes and idempotent late usage settlement', async () => {
    await state.pool!.query(`
      INSERT INTO users(id,phone,created_at) VALUES ('free-user','13000000002',now()),('other-user','13000000003',now());
      INSERT INTO chat_sessions(id,account_id,user_id,title) VALUES ('free-session','web:free-user','free-user','Synthetic');
      INSERT INTO user_model_preferences(user_id,pool_key) VALUES ('free-user','benefit'),('other-user','official');
      INSERT INTO benefit_daily_usage(user_id,allowance_date) VALUES
        ('free-user',CURRENT_DATE),('free-user',CURRENT_DATE-1),('other-user',CURRENT_DATE);
      INSERT INTO agent_requests(request_id,execution_id,account_id,session_id,owner_user_id,state,input,runtime,deadline_at) VALUES
        ('free-request','free-execution','web:free-user','free-session','free-user','running','{}','{}',now()+interval '1 minute'),
        ('old-request','old-execution','web:free-user','free-session','free-user','completed','{}','{}',now()),
        ('other-request','other-execution','web:other-user','other-session','other-user','queued','{}','{}',now()+interval '1 minute');
      INSERT INTO benefit_requests(request_id,user_id,allowance_date,policy,state,queue_deadline_at) VALUES
        ('free-request','free-user',CURRENT_DATE,'{}','running',now()),
        ('old-request','free-user',CURRENT_DATE-1,'{}','consumed',now()),
        ('other-request','other-user',CURRENT_DATE,'{}','reserved',now());
      INSERT INTO benefit_model_attempts(id,request_id,node_id,is_probe,input_tokens,output_tokens,health_generation,state) VALUES
        ('free-attempt','free-request','synthetic-node',false,1,1,0,'reserved'),
        ('old-attempt','old-request','synthetic-node',false,1,1,0,'settled'),
        ('probe-attempt',NULL,'synthetic-node',true,1,1,0,'settled');
    `);

    await createManualMemory('free-user', {
      content: 'Synthetic removable memory',
    });
    const otherMemory = await createManualMemory('other-user', {
      content: 'Synthetic retained memory',
    });
    await deleteUser('free-user');

    for (const table of [
      'memory_scopes',
      'memory_entities',
      'memory_sources',
      'memory_items',
      'memory_jobs',
      'memory_exclusions',
    ])
      expect(
        (
          await state.pool!.query(
            `SELECT 1 FROM ${table} WHERE owner_user_id='free-user'`,
          )
        ).rowCount,
      ).toBe(0);
    expect(
      (
        await state.pool!.query('SELECT 1 FROM memory_items WHERE id=$1', [
          otherMemory.id,
        ])
      ).rowCount,
    ).toBe(1);

    for (const [table, column] of [
      ['users', 'id'],
      ['chat_sessions', 'user_id'],
      ['user_model_preferences', 'user_id'],
      ['benefit_daily_usage', 'user_id'],
      ['benefit_requests', 'user_id'],
    ]) {
      expect(
        (
          await state.pool!.query(
            `SELECT 1 FROM ${table} WHERE ${column}='free-user'`,
          )
        ).rowCount,
      ).toBe(0);
    }
    expect(
      (await state.pool!.query("SELECT 1 FROM users WHERE id='other-user'"))
        .rowCount,
    ).toBe(1);
    expect(
      (
        await state.pool!.query(
          "SELECT 1 FROM user_model_preferences WHERE user_id='other-user'",
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await state.pool!.query(
          "SELECT 1 FROM benefit_daily_usage WHERE user_id='other-user'",
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await state.pool!.query(
          "SELECT 1 FROM benefit_requests WHERE user_id='other-user'",
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await state.pool!.query(
          'SELECT id,request_id,is_probe FROM benefit_model_attempts ORDER BY id',
        )
      ).rows,
    ).toEqual([
      { id: 'free-attempt', request_id: null, is_probe: false },
      { id: 'old-attempt', request_id: null, is_probe: false },
      { id: 'probe-attempt', request_id: null, is_probe: true },
    ]);
    const usage = async () =>
      (
        await state.pool!.query(
          "SELECT input_tokens,output_tokens,state FROM benefit_model_attempts WHERE id='free-attempt'",
        )
      ).rows[0];
    expect(await usage()).toEqual({
      input_tokens: '1',
      output_tokens: '1',
      state: 'reserved',
    });
    for (let index = 0; index < 2; index += 1) {
      expect(
        (
          await state.pool!.query(
            "SELECT settle_benefit_attempt('free-attempt',3,4,true,'success') AS settled",
          )
        ).rows[0].settled,
      ).toBe(true);
      expect(await usage()).toEqual({
        input_tokens: '3',
        output_tokens: '4',
        state: 'settled',
      });
    }
  });
});
