import {
  startBackgroundAttempt,
  endBackgroundAttempt,
  expireBackgroundAttempts,
  checkCapacity,
} from '#modules/billing/model-attempts';
import { transaction } from '#infrastructure/transaction';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import pg from 'pg';
import { beforeAll, afterAll, it, describe, expect, vi } from 'vitest';
import type { RunSharedTurn } from '@fateclaw/contracts/agent';
import { closeDbPool, initDbPool, getDbPool } from '#infrastructure/db-pool';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import { createChatSession } from '#infrastructure/repositories/chat-repository';
import { sendOwnedChatSessionMessage } from '#modules/chat/chat-session-turn';
import { startTurnWorker } from '#runtime/turns/worker';
import { MAX_ACTIVE_TURNS } from '#runtime/turns/queue';

vi.mock('#infrastructure/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('#modules/system/system-config', async (original) => ({
  ...(await original<typeof import('#modules/system/system-config')>()),
  resolveUserLlmRuntime: async () => ({
    source: 'official',
    poolKey: 'official',
    billingMode: 'metered',
    modelConfigId: 'published',
    poolRevision: 1,
    providerKey: 'offline',
    model: 'transport',
    piApi: 'openai-completions',
    authMode: 'openai_api_key',
    secret: 'never-leaves-this-test',
    contextWindowTokens: 128000,
    maxOutputTokens: 500,
    poolNodes: [
      {
        modelConfigId: 'replay-node',
        revision: 1,
        model: 'transport',
        piApi: 'openai-completions',
        authMode: 'openai_api_key',
        apiKey: 'never-leaves-this-test',
        providerKey: 'offline',
        weight: 1,
      },
    ],
    inputTokenPricePerMillionCoins: 10,
    outputTokenPricePerMillionCoins: 20,
  }),
}));

const root = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;
describe.skipIf(!root)(
  'shared worker capacity with a recorded transport and no Redis',
  () => {
    const name = 'test_turns_' + randomUUID().replaceAll('-', '');
    let control: pg.Pool, uri: string;
    const runners: Array<() => Promise<void>> = [];
    const users = new Map<string, number>();
    let active = 0,
      peak = 0,
      peakUser = 0;
    const run: RunSharedTurn = async (turn, host) => {
      const attemptId = randomUUID();
      if (
        (await host.beforeModel({
          attemptId,
          skillIds: [],
          node: turn.llmRuntime.poolNodes![0],
          estimatedInput: 2000,
          maxOutput: 500,
        })) === 'busy'
      )
        throw new Error('Unexpected refusal');
      peak = Math.max(peak, ++active);
      users.set(turn.ownerUserId, (users.get(turn.ownerUserId) ?? 0) + 1);
      peakUser = Math.max(peakUser, users.get(turn.ownerUserId)!);
      try {
        await delay(25);
        await host.afterModel({
          attemptId,
          input: 2000,
          output: 500,
          known: true,
          outcome: 'success',
          firstContentMs: 20,
        });
        if (turn.history.length)
          throw new Error('History leaked between sessions');
        return {
          type: 'response',
          text: 'owner:' + turn.ownerUserId + ' asked:' + turn.userMessage,
          status: 'success',
        };
      } finally {
        active--;
        users.set(turn.ownerUserId, users.get(turn.ownerUserId)! - 1);
      }
    };
    beforeAll(async () => {
      control = new pg.Pool({ connectionString: root });
      await control.query('CREATE DATABASE "' + name + '"');
      const url = new URL(root!);
      url.pathname = '/' + name;
      uri = url.href;
      const db = initDbPool(uri);
      const client = await db.connect();
      try {
        await runDatabaseMigrations(client);
      } finally {
        client.release();
      }
      await db.query(`INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled)
   VALUES('replay-node','replay-node','openai-completions','test','transport',true);
   INSERT INTO official_model_pool_nodes(model_config_id,weight,pool_id,revision) VALUES('replay-node',1,'default',1);
   UPDATE official_model_pool_settings SET enabled=true WHERE id='default'`);
      runners.push(
        await startTurnWorker(run, uri),
        await startTurnWorker(run, uri),
      );
    }, 15000);
    afterAll(async () => {
      await Promise.all(runners.map((close) => close()));
      await closeDbPool();
      if (control) {
        await control.query('DROP DATABASE IF EXISTS "' + name + '"');
        await control.end();
      }
    });
    it('reserves space for live conversations across duplicate endpoints and reclaims crashed previews', async () => {
      const db = getDbPool();
      const node = { modelConfigId: 'replay-node', revision: 1 };
      const candidates = Array.from({ length: 12 }, () => randomUUID());
      const accepted = await Promise.allSettled(
        candidates.map((id) => startBackgroundAttempt(id, node, 'preview')),
      );
      expect(accepted.filter((x) => x.status === 'fulfilled')).toHaveLength(2);
      const active = (
        await db.query(
          "SELECT id FROM provider_usage WHERE attempt_status='dispatching'",
        )
      ).rows;
      expect(active).toHaveLength(2);
      expect(
        await transaction((client) => checkCapacity(client, node, 'chat')),
      ).toEqual({ revision: 1 });
      await endBackgroundAttempt(active[0].id, {
        known: true,
        input: 2,
        output: 1,
        outcome: 'success',
      });
      await db.query(
        "UPDATE provider_usage SET created_at=now()-interval '10 minutes' WHERE id=$1",
        [active[1].id],
      );
      await expireBackgroundAttempts();
      expect(
        (
          await db.query(
            'SELECT attempt_status FROM provider_usage WHERE id=$1',
            [active[1].id],
          )
        ).rows[0].attempt_status,
      ).toBe('unknown');
      await db.query(`INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled)
    VALUES('secondary','secondary','openai-completions','backup','transport',true);
    INSERT INTO official_model_pool_nodes(model_config_id,weight,pool_id,revision) VALUES('secondary',1,'default',1);
    INSERT INTO provider_usage(id,model_id,purpose,input_tokens,output_tokens,usage_known,attempt_status)
    SELECT 'capacity-'||i,'secondary','chat',0,0,false,'dispatching' FROM generate_series(1,8) i`);
      expect(
        await transaction((client) => checkCapacity(client, node, 'chat')),
      ).toBe('busy');
      await db.query(
        "UPDATE official_model_configs SET base_url='https://separate.example/v1' WHERE id='secondary'",
      );
      expect(
        await transaction((client) => checkCapacity(client, node, 'chat')),
      ).toEqual({ revision: 1 });
      await db.query(
        "DELETE FROM provider_usage WHERE id LIKE 'capacity-%' OR purpose='preview'",
      );
    });
    const create = async (id: string, owner: string, credit = 15) => {
      const db = getDbPool();
      await db.query(
        'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),$2) ON CONFLICT DO NOTHING',
        [owner, credit],
      );
      await createChatSession({
        id,
        accountId: 'web:' + owner,
        userId: owner,
        title: 'test',
      });
      return () =>
        sendOwnedChatSessionMessage(owner, id, {
          inputKind: 'normal',
          content: 'topic:' + id,
        });
    };
    const completed = async (ids: string[]) => {
      let rows: pg.QueryResultRow[] = [];
      await vi.waitFor(
        async () => {
          rows = (
            await getDbPool().query(
              `SELECT a.session_id,a.owner_user_id,a.outcome,m.content,
      a.metrics->>'queueMs' queue_ms,a.metrics->>'durationMs' total_ms,
      (SELECT count(*)::int FROM wallet_transactions w WHERE w.request_id=a.request_id) postings,
      b.actual_charge_coins::float8 fee
     FROM agent_requests a JOIN agent_result_deliveries d USING(request_id) JOIN billing_request_reservations b USING(request_id)
     JOIN messages m ON m.id=d.final_message_id AND m.account_id=a.account_id
     WHERE a.session_id=ANY($1::text[]) AND a.state='completed' AND b.charge_state='charged'`,
              [ids],
            )
          ).rows;
          expect(rows.length).toBe(ids.length);
        },
        { interval: 20, timeout: 10000 },
      );
      for (const r of rows) {
        expect(r.outcome).toBe('success');
        expect(r.content).toBe(
          'owner:' + r.owner_user_id + ' asked:topic:' + r.session_id,
        );
        expect([r.postings, r.fee]).toEqual([1, 0.03]);
      }
      return rows;
    };
    it.each([1, 4, 8, 16, 32])(
      'delivers %i simultaneous sessions once, with independent wallets',
      async (count) => {
        const ids = Array.from(
          { length: count },
          (_, i) => `session-cap-${count}-${i}`,
        );
        const send = await Promise.all(
          ids.map((id, i) => create(id, 'user-' + count + '-' + i)),
        );
        const lag = monitorEventLoopDelay({ resolution: 5 });
        lag.enable();
        peak = 0;
        const started = performance.now();
        const admissions = await Promise.all(send.map((start) => start()));
        expect(admissions.map((x) => x.ok)).toEqual(ids.map(() => true));
        const rows = await completed(ids);
        const elapsed = performance.now() - started;
        lag.disable();
        const percentile = (key: string, p: number) =>
          rows.map((r) => Number(r[key])).sort((a, b) => a - b)[
            Math.ceil(count * p) - 1
          ];
        console.info(
          'turn-capacity',
          JSON.stringify({
            sessions: count,
            peak,
            ms: Math.round(elapsed),
            rps: Math.round((1000 * count) / elapsed),
            p50: percentile('total_ms', 0.5),
            p95: percentile('total_ms', 0.95),
            queue95: percentile('queue_ms', 0.95),
            lag95: +(lag.percentile(95) / 1e6).toFixed(1),
            dbPool: getDbPool().totalCount,
            rssMiB: Math.round(process.memoryUsage().rss / 1048576),
          }),
        );
        expect(peak).toBeLessThanOrEqual(MAX_ACTIVE_TURNS);
        expect(peakUser).toBe(1);
      },
      15000,
    );
    it.each([1, 4, 8, 16, 32])(
      'limits concurrent admissions of %i requests by one owner',
      async (count) => {
        const owner = 'one-' + count;
        const ids = Array.from(
          { length: count },
          (_, i) => `session-one-${count}-${i}`,
        );
        const send = await Promise.all(ids.map((id) => create(id, owner)));
        const results = await Promise.all(send.map((start) => start()));
        const accepted = ids.filter((_, i) => results[i].ok);
        expect(accepted.length).toBeGreaterThan(0);
        expect(results.filter((x) => !x.ok && x.statusCode !== 409)).toEqual(
          [],
        );
        await completed(accepted);
        expect(peakUser).toBeLessThanOrEqual(2);
        const {
          rows: [state],
        } = await getDbPool().query(
          'SELECT purchased_coins::float8 credit FROM users WHERE id=$1',
          [owner],
        );
        expect(state.credit).toBeCloseTo(15 - accepted.length * 0.03, 2);
      },
      15000,
    );
    it('keeps low balance exposure to one and excludes same-session writers', async () => {
      const [one, two] = await Promise.all([
        create('session-low-a', 'low', 1),
        create('session-low-b', 'low', 1),
      ]);
      const results = await Promise.all([one(), two(), one()]);
      expect(results.filter((x) => x.ok)).toHaveLength(1);
      await completed([results[1].ok ? 'session-low-b' : 'session-low-a']);
      expect(
        (await getDbPool().query('SELECT 1 FROM turn_commitments')).rowCount,
      ).toBe(0);
    });
  },
);
