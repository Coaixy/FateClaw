import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetDbPool, mockGetUserByIdUsing, mockLoggerWarn } = vi.hoisted(
  () => ({
    mockGetDbPool: vi.fn(),
    mockGetUserByIdUsing: vi.fn(),
    mockLoggerWarn: vi.fn(),
  }),
);

vi.mock('#infrastructure/config', () => ({
  MAX_OVERDRAFT_COINS: 50,
}));

vi.mock('#infrastructure/db-pool', () => ({
  getDbPool: mockGetDbPool,
}));

vi.mock('#infrastructure/repositories/users-repository', () => ({
  getUserByIdUsing: mockGetUserByIdUsing,
}));

vi.mock('#infrastructure/logger', () => ({
  logger: {
    warn: mockLoggerWarn,
    // billing-repository 现引入 config.js → env.js，后者在无 .env 时会调 logger.debug
    // （CI 环境无 .env）。补全常用方法，避免 mock 缺失导致整个 suite 加载即崩。
    debug: vi.fn(),
    info: vi.fn(),
    error: vi.fn(),
  },
}));

import {
  listStalePendingReservations,
  deductBalanceCoins,
  deductModelChargeCoinsAllowDebt,
  getVisibleWalletTransactionsByUserId,
  insertRechargeOrder,
  reconcileStaleBillingReservations,
  expireUserBonusBalanceBefore,
  listBillingRequestReservations,
  listBillingRequestReservationsPageForAdmin,
  listRechargeOrdersForAdmin,
  listWalletTransactionsForAdmin,
  reserveUserBalanceCoins,
  settleRechargeOrderPaid,
} from '#infrastructure/repositories/billing-repository';

interface QueryCall {
  sql: string;
  params?: unknown[];
}

type MockQueryResult = unknown[] | { rows?: unknown[]; rowCount?: number };

function normalizeResult(result: MockQueryResult | undefined) {
  if (Array.isArray(result)) return { rows: result, rowCount: result.length };
  return {
    rows: result?.rows ?? [],
    rowCount: result?.rowCount ?? result?.rows?.length ?? 0,
  };
}

function createMockPool(
  poolResults: MockQueryResult[] = [],
  clientResults: MockQueryResult[] = [],
) {
  const calls: QueryCall[] = [];
  const clientCalls: QueryCall[] = [];
  let poolIdx = 0;
  let clientIdx = 0;
  const client = {
    async query(sql: string, params?: unknown[]) {
      clientCalls.push({ sql, params });
      return normalizeResult(clientResults[clientIdx++]);
    },
    release: vi.fn(),
  };
  const pool = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      return normalizeResult(poolResults[poolIdx++]);
    },
    async connect() {
      return client;
    },
  };
  mockGetDbPool.mockReturnValue(pool);
  return { calls, clientCalls, client };
}

describe('billing repository', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('filters unresolved durable requests before limiting the stale billing batch', async () => {
    const { calls } = createMockPool([[]]);
    await listStalePendingReservations('2026-01-01T00:00:00Z', 100);
    const sql = calls[0].sql;
    expect(sql).toContain('NOT EXISTS (SELECT 1 FROM agent_requests');
    expect(sql).toContain('OR EXISTS (SELECT 1 FROM conversation_logs');
    expect(sql.indexOf('OR EXISTS')).toBeLessThan(sql.indexOf('LIMIT $2'));
  });

  it('inserts recharge orders and serializes metadata', async () => {
    const { calls } = createMockPool([[{ id: 'order-1', amount_coins: 10 }]]);

    await expect(
      insertRechargeOrder({
        id: 'order-1',
        userId: 'user-1',
        tradeId: 'trade-1',
        payType: 'alipay',
        amountCoins: 10,
        metadata: { plan: 'basic' },
      }),
    ).resolves.toEqual({ id: 'order-1', amount_coins: 10 });

    expect(calls[0]?.sql).toContain('INSERT INTO recharge_orders');
    expect(calls[0]?.params).toEqual([
      'order-1',
      'user-1',
      'trade-1',
      'alipay',
      10,
      JSON.stringify({ plan: 'basic' }),
    ]);
  });

  it('settles pending recharge orders transactionally and writes wallet flow', async () => {
    const order = {
      id: 'order-1',
      user_id: 'user-1',
      trade_id: 'trade-1',
      provider: 'epay',
      provider_trade_id: null,
      pay_type: 'alipay',
      amount_coins: 10,
      status: 'pending',
      credit_status: 'pending',
    };
    const updated = { ...order, status: 'paid', credit_status: 'credited' };
    const { clientCalls, client } = createMockPool(
      [],
      [
        [],
        [{ user_id: 'user-1' }],
        [{ id: 'user-1' }],
        [order],
        { rowCount: 1 },
        [],
        [updated],
        [],
      ],
    );

    await expect(
      settleRechargeOrderPaid({
        tradeId: 'trade-1',
        providerTradeId: 'provider-1',
        payType: 'wechat',
      }),
    ).resolves.toEqual(updated);

    expect(clientCalls[0]?.sql).toBe('BEGIN');
    expect(clientCalls[2]?.sql).toContain('FROM users WHERE id=$1 FOR UPDATE');
    expect(clientCalls[3]?.sql).toContain('FOR UPDATE');
    expect(clientCalls[4]?.sql).toContain('SET purchased_coins');
    expect(clientCalls[5]?.sql).toContain('INSERT INTO wallet_transactions');
    expect(clientCalls[5]?.params?.[1]).toBe('user-1');
    expect(clientCalls[5]?.params?.[3]).toBe(10);
    expect(clientCalls[6]?.sql).toContain('UPDATE recharge_orders');
    expect(clientCalls[7]?.sql).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('links model charges using owner-scoped deliveries', async () => {
    const { calls } = createMockPool();

    await expect(
      getVisibleWalletTransactionsByUserId('user-1', 20),
    ).resolves.toEqual([]);

    expect(calls[0]?.sql).toContain("w.kind='overage_charge'");
    expect(calls[0]?.sql).toContain('a.owner_user_id=w.user_id');
    expect(calls[0]?.params).toEqual(['user-1', 20, null]);
  });

  it('caps billing reservation list filters and keeps params ordered', async () => {
    const { calls } = createMockPool();

    await listBillingRequestReservations({
      userId: 'user-1',
      holdState: 'held',
      chargeState: 'pending',
      limit: 999,
    });

    expect(calls[0]?.sql).toContain('user_id = $1');
    expect(calls[0]?.sql).toContain('hold_state = $2');
    expect(calls[0]?.sql).toContain('charge_state = $3');
    expect(calls[0]?.sql).toContain('LIMIT $4 OFFSET $5');
    expect(calls[0]?.params).toEqual(['user-1', 'held', 'pending', 200, 0]);
  });

  it('selects stale billing reservations in SQL before reconciliation', async () => {
    const { calls } = createMockPool([[]]);

    await expect(
      reconcileStaleBillingReservations('2026-05-30T00:00:00.000Z', 999),
    ).resolves.toEqual({ released: 0, requestIds: [] });

    expect(calls[0]?.sql).toContain("hold_state = 'held'");
    expect(calls[0]?.sql).toContain("charge_state = 'pending'");
    expect(calls[0]?.sql).toContain('updated_at < $1');
    expect(calls[0]?.sql).toContain('ORDER BY updated_at ASC');
    expect(calls[0]?.params).toEqual(['2026-05-30T00:00:00.000Z', 200]);
  });

  it('lists admin billing reservations with filters and total count', async () => {
    const { calls } = createMockPool([
      [{ cnt: '6' }],
      [
        {
          request_id: 'request-1',
          user_id: 'user-1',
          reserved_coins: '1.25',
          actual_charge_coins: '0.5',
          total_overage_cost_coins: '0.5',
        },
      ],
    ]);

    await expect(
      listBillingRequestReservationsPageForAdmin({
        userId: 'user-1',
        holdState: 'held',
        chargeState: 'pending',
        limit: 20,
        offset: 40,
      }),
    ).resolves.toEqual({
      reservations: [
        {
          request_id: 'request-1',
          user_id: 'user-1',
          reserved_coins: 1.25,
          actual_charge_coins: 0.5,
          total_overage_cost_coins: 0.5,
        },
      ],
      total: 6,
    });

    expect(calls[0]?.sql).toContain('FROM billing_request_reservations');
    expect(calls[0]?.sql).toContain('user_id = $1');
    expect(calls[0]?.sql).toContain('hold_state = $2');
    expect(calls[0]?.sql).toContain('charge_state = $3');
    expect(calls[1]?.sql).toContain('LIMIT $4 OFFSET $5');
    expect(calls[1]?.params).toEqual(['user-1', 'held', 'pending', 20, 40]);
  });

  it('lists admin recharge orders with filters and total count', async () => {
    const { calls } = createMockPool([
      [{ cnt: '3' }],
      [
        {
          id: 'order-1',
          user_id: 'user-1',
          user_phone: '13800138000',
          amount_coins: '19.5',
        },
      ],
    ]);

    await expect(
      listRechargeOrdersForAdmin({
        userId: 'user-1',
        status: 'paid',
        payType: 'wechat',
        limit: 500,
        offset: 10,
      }),
    ).resolves.toEqual({
      orders: [
        {
          id: 'order-1',
          user_id: 'user-1',
          user_phone: '13800138000',
          amount_coins: 19.5,
        },
      ],
      total: 3,
    });

    expect(calls[0]?.sql).toContain('FROM recharge_orders ro');
    expect(calls[0]?.sql).toContain('ro.user_id = $1');
    expect(calls[0]?.sql).toContain('ro.status = $2');
    expect(calls[0]?.sql).toContain('ro.pay_type = $3');
    expect(calls[1]?.sql).toContain('LEFT JOIN users u ON u.id = ro.user_id');
    expect(calls[1]?.sql).toContain('LIMIT $4 OFFSET $5');
    expect(calls[1]?.params).toEqual(['user-1', 'paid', 'wechat', 200, 10]);
  });

  it('lists admin wallet transactions with filters and total count', async () => {
    const { calls } = createMockPool([
      [{ cnt: '2' }],
      [
        {
          id: 'tx-1',
          user_id: 'user-1',
          user_phone: null,
          kind: 'overage_charge',
          amount_coins: '-0.25',
          reserved_delta_coins: '0',
        },
      ],
    ]);

    await expect(
      listWalletTransactionsForAdmin({
        userId: 'user-1',
        kind: 'overage_charge',
        limit: 30,
        offset: 5,
      }),
    ).resolves.toEqual({
      transactions: [
        {
          id: 'tx-1',
          user_id: 'user-1',
          user_phone: null,
          kind: 'overage_charge',
          amount_coins: -0.25,
          reserved_delta_coins: 0,
        },
      ],
      total: 2,
    });

    expect(calls[0]?.sql).toContain('FROM wallet_transactions wt');
    expect(calls[0]?.sql).toContain('wt.user_id = $1');
    expect(calls[0]?.sql).toContain('wt.kind = $2');
    expect(calls[1]?.sql).toContain('LEFT JOIN users u ON u.id = wt.user_id');
    expect(calls[1]?.sql).toContain('LIMIT $3 OFFSET $4');
    expect(calls[1]?.params).toEqual(['user-1', 'overage_charge', 30, 5]);
  });

  it('records metered requests without reserving balance', async () => {
    const user = {
      id: 'user-1',
      purchased_coins: 10,
      bonus_coins: 2,
      reserved_coins: 3,
    };
    mockGetUserByIdUsing.mockResolvedValue(user);
    const { clientCalls, client } = createMockPool([], [[], [], []]);

    await expect(
      reserveUserBalanceCoins({
        userId: 'user-1',
        amountCoins: 20,
        requestId: 'request-1',
        yearMonth: '2026-05',
      }),
    ).resolves.toEqual({
      user,
      reservedCoins: 0,
    });

    expect(clientCalls[0]?.sql).toBe('BEGIN');
    expect(mockGetUserByIdUsing).toHaveBeenCalledWith(client, 'user-1');
    expect(clientCalls[2]?.sql).toContain(
      'INSERT INTO billing_request_reservations',
    );
    expect(clientCalls[2]?.params?.slice(0, 6)).toEqual([
      'request-1',
      'user-1',
      null,
      '2026-05',
      0,
      'none',
    ]);
    expect(clientCalls[3]?.sql).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('deducts bonus grants before purchased balance', async () => {
    const clientCalls: QueryCall[] = [];
    const client = {
      async query(sql: string, params?: unknown[]) {
        clientCalls.push({ sql, params });
        if (sql.includes('FROM balance_grants')) {
          return normalizeResult([
            { id: 'batch-1', remaining_coins: 3 },
            { id: 'batch-2', remaining_coins: 10 },
          ]);
        }
        return normalizeResult([]);
      },
    };

    await expect(
      deductBalanceCoins(
        client as never,
        {
          id: 'user-1',
          purchased_coins: 5,
          bonus_coins: 10,
          reserved_coins: 0,
        } as never,
        8,
      ),
    ).resolves.toEqual({
      bonusDeducted: 8,
      purchasedDeducted: 0,
      grantDeductions: [
        { grantId: 'batch-1', coins: 3 },
        { grantId: 'batch-2', coins: 5 },
      ],
      balanceSource: 'bonus',
    });

    expect(clientCalls[1]?.sql).toContain('UPDATE balance_grants');
    expect(clientCalls[1]?.params).toEqual([3, 'batch-1']);
    expect(clientCalls[2]?.params).toEqual([5, 'batch-2']);
    expect(clientCalls[3]?.sql).toContain('SET bonus_coins');
    expect(clientCalls[3]?.params).toEqual([8, 0, 'user-1']);
  });

  it('allows official model settlement to put purchased balance in debt', async () => {
    const clientCalls: QueryCall[] = [];
    const updated = {
      id: 'user-1',
      purchased_coins: -5,
      bonus_coins: 0,
      reserved_coins: 0,
    };
    const client = {
      async query(sql: string, params?: unknown[]) {
        clientCalls.push({ sql, params });
        if (sql.includes('FROM balance_grants')) {
          return normalizeResult([]);
        }
        if (sql.includes('UPDATE users')) {
          return normalizeResult([updated]);
        }
        return normalizeResult([]);
      },
    };

    await expect(
      deductModelChargeCoinsAllowDebt(
        client as never,
        {
          id: 'user-1',
          purchased_coins: 0,
          bonus_coins: 0,
          reserved_coins: 0,
        } as never,
        5,
      ),
    ).resolves.toEqual({
      bonusDeducted: 0,
      purchasedDeducted: 5,
      grantDeductions: [],
      balanceSource: 'purchased',
      user: updated,
    });

    expect(clientCalls[1]?.sql).toContain('SET bonus_coins');
    expect(clientCalls[1]?.params).toEqual([0, 5, 'user-1']);
  });

  it('expires stale user bonus grants before wallet balance reads', async () => {
    mockGetUserByIdUsing.mockResolvedValue({
      id: 'user-1',
      purchased_coins: 0,
      bonus_coins: 8,
      reserved_coins: 0,
    });
    const grant = {
      id: 'grant-1',
      user_id: 'user-1',
      source: 'daily_sign_in',
      granted_by: null,
      amount_coins: 8,
      remaining_coins: 5,
      note: null,
      expires_at: '2026-05-01T00:00:00.000Z',
      status: 'active',
      created_at: '2026-04-01T00:00:00.000Z',
      updated_at: '2026-04-01T00:00:00.000Z',
    };
    const { clientCalls, client } = createMockPool(
      [],
      [[], [grant], [], [], [], []],
    );

    await expect(
      expireUserBonusBalanceBefore('user-1', '2026-06-01T00:00:00.000Z'),
    ).resolves.toEqual({ expired: 1, totalCoinsExpired: 5 });

    expect(mockGetUserByIdUsing).toHaveBeenCalledWith(client, 'user-1', {
      forUpdate: true,
    });
    expect(clientCalls[1]?.sql).toContain('expires_at < $2');
    expect(clientCalls[2]?.sql).toContain("SET status = 'expired'");
    expect(clientCalls[2]?.params).toEqual([['grant-1']]);
    expect(clientCalls[3]?.sql).toContain('SET bonus_coins');
    expect(clientCalls[3]?.params).toEqual([5, 'user-1']);
    expect(clientCalls[4]?.sql).toContain('INSERT INTO wallet_transactions');
    expect(clientCalls[4]?.params?.[2]).toBe('bonus_expire');
    expect(clientCalls[5]?.sql).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('charges the rounded per-request model cost directly', async () => {
    const user = {
      id: 'user-1',
      purchased_coins: 10,
      bonus_coins: 0,
      reserved_coins: 0,
    };
    const reservation = {
      request_id: 'request-1',
      user_id: 'user-1',
      model_config_id: 'model-1',
      year_month: '2026-05',
      reserved_coins: 0,
      hold_state: 'none',
      charge_state: 'pending',
      actual_charge_coins: 0,
      total_overage_tokens: 0,
      total_overage_cost_coins: 0,
    };
    const monthlyState = {
      user_id: 'user-1',
      year_month: '2026-05',
      billed_overage_tokens: 100,
      billed_overage_cost_coins: 2.4,
    };
    const updated = {
      ...user,
      purchased_coins: 9.37,
    };
    mockGetUserByIdUsing.mockResolvedValue(user);
    // 单层化后结算 pending 路径不再读 membership_config / allowance，client 查询序列为：
    // BEGIN, SELECT reservation, advisory_lock, INSERT monthly_billing_state,
    // SELECT balance_grants, UPDATE users, UPDATE monthly_billing_state,
    // UPDATE reservation, INSERT wallet_transactions(overage_charge), COMMIT。
    const { clientCalls, client } = createMockPool(
      [],
      [[], [reservation], [], [monthlyState], [], [updated], [], [], [], []],
    );

    const { settleUserModelChargeCoins } =
      await import('#infrastructure/repositories/billing-repository');

    await expect(
      settleUserModelChargeCoins('request-1', 141_873, 0.63),
    ).resolves.toMatchObject({
      actualChargeCoins: 0.63,
      user: updated,
    });

    expect(clientCalls[3]?.sql).toContain('billed_overage_cost_coins');
    const monthlyUpdate = clientCalls.find((call) =>
      call.sql.includes('UPDATE monthly_billing_state'),
    );
    expect(monthlyUpdate?.params).toEqual([141_873, 3.03, 'user-1', '2026-05']);
    expect(
      clientCalls.some(
        (call) =>
          call.sql.includes('INSERT INTO wallet_transactions') &&
          call.params?.[2] === 'overage_charge',
      ),
    ).toBe(true);
    const chargeTransaction = clientCalls.find(
      (call) =>
        call.sql.includes('INSERT INTO wallet_transactions') &&
        call.params?.[2] === 'overage_charge',
    );
    expect(chargeTransaction?.params?.[3]).toBe(-0.63);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('caps overdraft at MAX_OVERDRAFT_COINS and lets the platform absorb the excess', async () => {
    // 余额为 0 的用户发起真实成本 500 的超大请求：可消费 0 + 欠费上限 50 = 最多实扣 50，
    // 剩余 450 平台兜底吸收，防止透支任意金额后弃号薅羊毛。
    const user = {
      id: 'user-1',
      purchased_coins: 0,
      bonus_coins: 0,
      reserved_coins: 0,
    };
    const reservation = {
      request_id: 'request-1',
      user_id: 'user-1',
      model_config_id: 'model-1',
      year_month: '2026-05',
      reserved_coins: 0,
      hold_state: 'none',
      charge_state: 'pending',
      actual_charge_coins: 0,
      total_overage_tokens: 0,
      total_overage_cost_coins: 0,
    };
    const monthlyState = {
      user_id: 'user-1',
      year_month: '2026-05',
      billed_overage_tokens: 0,
      billed_overage_cost_coins: 0,
    };
    const updated = {
      ...user,
      purchased_coins: -50, // 实扣 50 后充值积分恰好降到欠费下限
    };
    mockGetUserByIdUsing.mockResolvedValue(user);
    const { clientCalls, client } = createMockPool(
      [],
      [[], [reservation], [], [monthlyState], [], [updated], [], [], [], []],
    );

    const { settleUserModelChargeCoins } =
      await import('#infrastructure/repositories/billing-repository');

    await expect(
      settleUserModelChargeCoins('request-1', 2_000_000, 500),
    ).resolves.toMatchObject({
      actualChargeCoins: 50,
      rawChargeCoins: 500,
      user: updated,
    });

    // 月度累计与钱包流水只记被封顶的实扣 50，reservation 仍登记真实成本 500（供审计兜底差额）。
    const monthlyUpdate = clientCalls.find((call) =>
      call.sql.includes('UPDATE monthly_billing_state'),
    );
    expect(monthlyUpdate?.params).toEqual([2_000_000, 50, 'user-1', '2026-05']);
    const reservationUpdate = clientCalls.find((call) =>
      call.sql.includes('UPDATE billing_request_reservations'),
    );
    expect(reservationUpdate?.params).toEqual([
      'request-1',
      50,
      2_000_000,
      500,
    ]);
    const chargeTransaction = clientCalls.find(
      (call) =>
        call.sql.includes('INSERT INTO wallet_transactions') &&
        call.params?.[2] === 'overage_charge',
    );
    expect(chargeTransaction?.params?.[3]).toBe(-50);
    expect(client.release).toHaveBeenCalledOnce();
  });

  it('returns existing settlement metadata for already-charged requests idempotently', async () => {
    const user = {
      id: 'user-1',
      purchased_coins: 10,
      bonus_coins: 0,
      reserved_coins: 0,
    };
    const reservation = {
      request_id: 'request-1',
      user_id: 'user-1',
      model_config_id: 'model-1',
      year_month: '2026-05',
      reserved_coins: 0,
      hold_state: 'none',
      charge_state: 'charged',
      actual_charge_coins: 0.63,
      total_overage_tokens: 1000,
      total_overage_cost_coins: 0.63,
    };
    mockGetUserByIdUsing.mockResolvedValue(user);
    // 单层化后幂等重结算只从 overage_charge 流水回看 rawRequestCostCoins，
    // 不再有 membership_covered/consumed 字段。
    const { clientCalls } = createMockPool(
      [],
      [
        [],
        [reservation],
        [
          {
            metadata: {
              rawRequestCostCoins: 0.63,
            },
          },
        ],
        [],
      ],
    );

    const { settleUserModelChargeCoins } =
      await import('#infrastructure/repositories/billing-repository');

    await expect(
      settleUserModelChargeCoins('request-1', 1000, 0.63),
    ).resolves.toMatchObject({
      actualChargeCoins: 0.63,
      rawChargeCoins: 0.63,
      user,
    });

    expect(clientCalls[2]?.sql).toContain('FROM wallet_transactions');
    expect(clientCalls[2]?.params).toEqual(['request-1']);
    expect(
      clientCalls.some((call) =>
        call.sql.includes('UPDATE billing_request_reservations'),
      ),
    ).toBe(false);
  });
});
