import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  pool: null as pg.Pool | null,
  del: vi.fn(),
}));
vi.mock('#infrastructure/db-pool', () => ({ getDbPool: () => state.pool }));
vi.mock('#infrastructure/redis', () => ({
  getRedis: () => ({ del: state.del }),
}));
import { MIGRATIONS } from '#infrastructure/migrations/manifest';
import {
  GLOBAL_AGENT_CONCURRENCY,
  getLocalAgentRuntimePolicy,
} from '#modules/system/runtime-policy';
import { runRuntimeUpgrades } from '#runtime/runtime-upgrades';

const connectionString = process.env.FATECLAW_TEST_RUNTIME_CONFIG_DATABASE_URL;
describe.skipIf(!connectionString)('runtime policy durability', () => {
  let admin: pg.Pool;
  let databaseName: string;
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString });
    databaseName = `fateclaw_runtime_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    const url = new URL(connectionString!);
    url.pathname = `/${databaseName}`;
    state.pool = new pg.Pool({ connectionString: url.toString(), max: 4 });
    const client = await state.pool.connect();
    try {
      for (const migration of MIGRATIONS) {
        if (migration.id === '0098_runtime_config') {
          await client.query(
            "UPDATE runtime_config SET agent_concurrency_limit=3,local_agent_max_processes=2,local_agent_idle_ttl_ms=120000 WHERE id='default'",
          );
        }
        await migration.up(client);
      }
    } finally {
      client.release();
    }
  }, 30_000);
  afterAll(async () => {
    await state.pool?.end();
    if (databaseName) await admin.query(`DROP DATABASE "${databaseName}"`);
    await admin?.end();
  });

  it('preserves existing admin limits and defaults WeChat access to disabled', async () => {
    expect(GLOBAL_AGENT_CONCURRENCY).toBe(10);
    expect(getLocalAgentRuntimePolicy().maxProcesses).toBe(4);
    expect(
      (await state.pool!.query('SELECT * FROM runtime_config')).rows[0],
    ).toMatchObject({
      agent_concurrency_limit: 3,
      local_agent_max_processes: 2,
      local_agent_idle_ttl_ms: 120_000,
      wechat_claw_enabled: false,
      revision: 1,
    });
  });

  it('retries cross-store upgrade work after failure and skips completed work', async () => {
    state.del.mockRejectedValueOnce(new Error('synthetic Redis outage'));
    await expect(runRuntimeUpgrades()).rejects.toThrow(
      'synthetic Redis outage',
    );
    expect(
      (
        await state.pool!.query(
          'SELECT completed_at FROM runtime_upgrade_tasks',
        )
      ).rows[0].completed_at,
    ).toBeNull();
    state.del.mockResolvedValue(0);
    await runRuntimeUpgrades();
    await runRuntimeUpgrades();
    expect(state.del).toHaveBeenCalledTimes(2);
    expect(
      (
        await state.pool!.query(
          'SELECT completed_at FROM runtime_upgrade_tasks',
        )
      ).rows[0].completed_at,
    ).not.toBeNull();
  });
});
