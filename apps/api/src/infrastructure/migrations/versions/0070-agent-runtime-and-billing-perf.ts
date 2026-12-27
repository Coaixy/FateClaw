import type pg from 'pg';

import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const agentRuntimeAndBillingPerfMigration: DatabaseMigration = {
  id: '0070_agent_runtime_and_billing_perf',
  description: '补登 agent 运行时超时/并发配置列与账单、用量性能索引',
  up: async (client: pg.PoolClient): Promise<void> => {
    await client.query(`
        ALTER TABLE runtime_config
          ADD COLUMN IF NOT EXISTS agent_request_timeout_ms integer NOT NULL DEFAULT 1800000,
          ADD COLUMN IF NOT EXISTS agent_account_concurrency integer NOT NULL DEFAULT 1
      `);

    await client.query(`
        CREATE INDEX IF NOT EXISTS idx_wallet_transactions_request_id
          ON wallet_transactions (request_id)
          WHERE request_id IS NOT NULL
      `);

    await client.query(`
        CREATE INDEX IF NOT EXISTS idx_daily_usage_date
          ON daily_usage (date)
      `);
  },
};
