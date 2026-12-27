import { createServer } from 'node:http';
import { once } from 'node:events';
import { closeAgentDb } from '../../../agent-runtime/src/agent-db.js';
import { lookupSkill } from '../../../agent-runtime/src/pi-runtime/tools/official-knowledge.js';
import {
  formatChatQuestions,
  nativeChatQuestions,
} from '@fateclaw/contracts/chat';
import { runSharedTurn } from '../../../agent-runtime/src/shared-turn.js';
import { seedOfficialSkillsFromRegistry } from '#infrastructure/paths';
import { configureSkill, skillActivity } from '#modules/agent/owner-service';
import {
  saveSiteSkillDraft,
  setPlatformSkillRelease,
} from '#infrastructure/repositories/platform-skills-repository';
import { captureCapabilities } from '#modules/agent/capabilities';
import { randomUUID } from 'node:crypto';
import fastifyJwt from '@fastify/jwt';
import Fastify from 'fastify';
import Redis from 'ioredis';
import pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import type {
  ChatSessionSendResponseDto,
  SessionMessageListResponseDto,
} from '@fateclaw/contracts/chat';

const { broker, model } = vi.hoisted(() => ({
  broker: { host: undefined as Redis | undefined, url: '' },
  model: vi.fn(async () => ({
    status: 'success' as const,
    result: 'Reply from the test model',
    usage: { promptTokens: 4, completionTokens: 3, totalTokens: 7 },
  })),
}));

vi.mock('#infrastructure/redis', () => ({ getRedis: () => broker.host }));
vi.mock('#modules/system/system-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('#modules/system/system-config')>()),
  resolveUserLlmRuntime: async () => ({
    poolKey: 'official',
    source: 'official',
    billingMode: 'metered',
    modelConfigId: 'test-model',
    providerKey: 'test-provider',
    piApi: 'openai-completions',
    displayName: 'Test model',
    secret: 'test-model-credential',
    secretSource: 'database',
    authMode: 'openai_api_key',
    baseUrl: broker.url,
    model: 'test-model',
    contextWindowTokens: 128000,
    maxOutputTokens: 1024,
    poolNodes: [
      {
        modelConfigId: 'test-node',
        baseUrl: broker.url,
        providerKey: 'test-provider',
        piApi: 'openai-completions',
        model: 'test-model',
        weight: 1,
        revision: 1,
        authMode: 'openai_api_key',
        apiKey: 'test-model-credential',
      },
    ],
    thinkingLevel: 'off',
    inputTokenPricePerMillionCoins: 24,
    outputTokenPricePerMillionCoins: 96,
  }),
}));
import { closeDbPool, getDbPool, initDbPool } from '#infrastructure/db-pool';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import { createChatSession } from '#infrastructure/repositories/chat-repository';
import { chatSessionsRoutes } from '#interfaces/http/chat-sessions-routes';
import { readTurn } from '#runtime/turns/snapshot';
import { getConversationLogSummaries } from '#infrastructure/repositories/conversation-log-repository';
import { collectRuntimeStatus } from '#runtime/runtime-status';
import {
  claimTurn,
  commitResult,
  renewTurn,
  takeResult,
  cancelTurn,
} from '#runtime/turns/queue';
import { executeTurn } from '#runtime/turns/worker';
import { deliverTurn } from '#runtime/turns/deliver';
import { loadTurnHistory } from '#runtime/turns/context';
import { beginAttempt, finishAttempt } from '#runtime/turns/gateway';
const databaseUrl = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;
const redisUrl = process.env.FATECLAW_TEST_REDIS_URL;

describe.skipIf(!databaseUrl || !redisUrl)('durable chat delivery', () => {
  it('accepts over HTTP and reconciles one stored reply without a WebSocket', async () => {
    const owner = `delivery-test-${randomUUID()}`;
    const accountId = `web:${owner}`;
    const sessionId = randomUUID();
    const database = `fateclaw_chat_test_${randomUUID().replaceAll('-', '')}`;
    const setup = new pg.Pool({ connectionString: databaseUrl });
    const app = Fastify();
    const requests: Array<{ messages: { role: string; content: unknown }[] }> =
      [];
    const script: Array<string | { name: string; args: object }> = [];
    const provider = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push(JSON.parse(Buffer.concat(chunks).toString()));
      const next = script.shift() ?? 'Unexpected provider request';
      const delta =
        typeof next === 'string'
          ? { content: next }
          : {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_' + requests.length,
                  type: 'function',
                  function: {
                    name: next.name,
                    arguments: JSON.stringify(next.args),
                  },
                },
              ],
            };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(
        'data: ' +
          JSON.stringify({
            choices: [
              {
                index: 0,
                delta: { role: 'assistant', ...delta },
                finish_reason: null,
              },
            ],
          }) +
          '\n\n',
      );
      res.write(
        'data: ' +
          JSON.stringify({
            choices: [
              {
                index: 0,
                delta: {},
                finish_reason: typeof next === 'string' ? 'stop' : 'tool_calls',
              },
            ],
            usage: {
              prompt_tokens: 1000,
              prompt_cache_hit_tokens: 750,
              completion_tokens: 500,
              total_tokens: 1500,
            },
          }) +
          '\n\n',
      );
      res.end('data: [DONE]\n\n');
    });
    try {
      provider.listen(0, '127.0.0.1');
      await once(provider, 'listening');
      const address = provider.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing test provider');
      broker.url = 'http://127.0.0.1:' + address.port + '/v1';

      await setup.query(`CREATE DATABASE "${database}"`);
      const connection = new URL(databaseUrl!);
      connection.pathname = `/${database}`;
      const db = await initDbPool(connection.toString()).connect();
      try {
        await runDatabaseMigrations(db);
      } finally {
        db.release();
      }
      await getDbPool().query(
        'INSERT INTO users (id, created_at,purchased_coins) VALUES ($1, now(),100)',
        [owner],
      );
      await getDbPool()
        .query(`INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled)
       VALUES('test-node','test-node','openai-completions','test','test-model',true);
       INSERT INTO official_model_pool_nodes(model_config_id,weight,pool_id,revision) VALUES('test-node',1,'default',1);
       UPDATE official_model_pool_settings SET enabled=true WHERE id='default'`);
      await getDbPool().query(
        "UPDATE official_model_configs SET base_url=$1 WHERE id='test-node'",
        [broker.url],
      );
      await seedOfficialSkillsFromRegistry();
      await createChatSession({
        id: sessionId,
        accountId,
        userId: owner,
        title: '未设置标题',
      });

      broker.host = new Redis(redisUrl!, {
        lazyConnect: true,
        commandTimeout: 5000,
      });
      await broker.host.connect();
      vi.stubEnv('REDIS_URL', redisUrl);
      vi.stubEnv('DATABASE_URL', connection.toString());
      await app.register(fastifyJwt, {
        secret: 'synthetic-chat-delivery-secret',
      });
      app.decorateRequest('requireAuth', async function () {
        await this.jwtVerify();
      });
      await app.register(chatSessionsRoutes, { prefix: '/api/chat-sessions' });
      const headers = {
        authorization: `Bearer ${app.jwt.sign({ userId: owner })}`,
      };
      const url = `/api/chat-sessions/s/${sessionId}/messages`;
      const submission_id = randomUUID();
      const accepted = await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { content: 'A test question', submission_id },
      });
      expect(accepted.statusCode, accepted.body).toBe(200);
      const response = accepted.json<ChatSessionSendResponseDto>();
      expect(response).toMatchObject({
        accepted: true,
        request_id: expect.any(String),
      });
      expect(model).not.toHaveBeenCalled();

      const {
        rows: [stored],
      } = await getDbPool().query(
        'SELECT input FROM agent_requests WHERE request_id=$1',
        [response.request_id],
      );
      expect(stored.input.walletSnapshot).toMatchObject({
        userId: owner,
        wallet: { availableCoins: 100, inArrears: false },
      });
      expect(stored.input).not.toHaveProperty('entitlementSnapshot');
      expect(JSON.stringify(stored)).not.toContain('test-model-credential');
      const again = await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { content: 'A test question', submission_id },
      });
      expect(again.json().request_id).toEqual(response.request_id);
      const conflict = await app.inject({
        method: 'POST',
        url,
        headers,
        payload: { content: 'Changed', submission_id },
      });
      expect(conflict.statusCode).toBe(409);
      const receipt = await app.inject({
        url: url + '/receipts/' + submission_id,
        headers,
      });
      expect(receipt.json()).toMatchObject({
        accepted: true,
        request_id: response.request_id,
      });
      const otherHeaders = {
        authorization: `Bearer ${app.jwt.sign({ userId: 'somebody-else' })}`,
      };
      expect(
        (
          await app.inject({
            url: url + '/receipts/' + submission_id,
            headers: otherHeaders,
          })
        ).statusCode,
      ).toBe(404);
      const row = (await claimTurn())!;
      expect(await readTurn('wrong', sessionId, row.request_id)).toBeNull();
      const snapshotUrl = `/api/chat-sessions/s/${sessionId}/turns/${row.request_id}`;
      expect(
        (await app.inject({ url: snapshotUrl, headers })).json(),
      ).toMatchObject({ epoch: 1, state: 'running', events: [] });
      expect(
        (await app.inject({ url: snapshotUrl, headers: otherHeaders }))
          .statusCode,
      ).toBe(404);
      expect(row.execution_epoch).toBe(1);
      await executeTurn(row, async (turn, host) => {
        expect(turn.history).toEqual([]);
        const attemptId = randomUUID();
        await host.beforeModel({
          attemptId,
          node: turn.llmRuntime.poolNodes![0],
          skillIds: [],
          estimatedInput: 1000,
          maxOutput: 1024,
        });
        host.publish({
          type: 'assistant_delta',
          turnIndex: 1,
          snapshot: 'Reply',
          delta: 'Reply',
        });
        host.progress({
          type: 'progress',
          metadata: {
            kind: 'tool_trace',
            tool_call_id: 'event-2',
            tool_name: 'read',
            tool_status: 'completed',
          },
        });
        const answer = await model();
        await host.afterModel({
          attemptId,
          input: 1000,
          output: 500,
          known: true,
          outcome: 'success',
        });
        return { type: 'response', status: 'success', text: answer.result };
      });
      const ready = (await takeResult())!;
      expect(ready.outcome).toBe('success');
      await deliverTurn(ready);
      await deliverTurn(ready);
      await vi.waitFor(
        async () => {
          const history = await app.inject({ method: 'GET', url, headers });
          expect(history.statusCode, history.body).toBe(200);
          const { messages, processing } =
            history.json<SessionMessageListResponseDto>();
          expect(processing).toBe(false);
          expect(messages).toHaveLength(2);
          expect(messages).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                content: 'A test question',
                is_bot_message: false,
              }),
              expect.objectContaining({
                content: expect.stringContaining('Reply from the test model'),
                is_bot_message: true,
                metadata: expect.objectContaining({
                  request_id: response.request_id,
                }),
              }),
            ]),
          );
        },
        { timeout: 5000 },
      );
      expect(model).toHaveBeenCalledOnce();
      const { rows } = await getDbPool().query(
        `SELECT r.state, d.delivered
         FROM agent_requests r JOIN agent_result_deliveries d USING (request_id)
         WHERE r.request_id = $1`,
        [response.request_id],
      );
      expect(rows).toEqual([{ state: 'completed', delivered: true }]);
      const after = (await app.inject({ url: snapshotUrl, headers })).json();
      expect(after.state).toBe('completed');
      expect(after.message.metadata).toMatchObject({
        billing_status: 'settled',
        actual_charge_coins: 0.07,
      });
      expect(after.message.metadata.steps).toHaveLength(1);
      const processUrl = url + '/' + after.message.id + '/query-process';
      const processResponse = await app.inject({ url: processUrl, headers });
      expect(processResponse.statusCode).toBe(200);
      expect(processResponse.json()).toMatchObject({
        available: true,
        timeline: [{ title: '查阅解读资料' }, { title: '完成回复' }],
      });
      expect(
        (await app.inject({ url: processUrl, headers: otherHeaders }))
          .statusCode,
      ).toBe(404);
      const [summary] = await getConversationLogSummaries(
        accountId,
        10,
        undefined,
        { source: 'tools', result: 'success', charge: 'charged', q: 'test' },
      );
      expect(summary).toMatchObject({
        reason: 'success',
        tool_call_count: 1,
        charged_coins: 0.07,
      });
      expect(summary.attempts?.length).toBe(1);
      expect((await collectRuntimeStatus()).completed).toBe(1);
      const dbPool = getDbPool();
      expect(
        (await dbPool.query('SELECT * FROM conversation_log_payloads'))
          .rowCount,
      ).toBe(0);
      expect(
        (
          await dbPool.query(
            `SELECT amount_coins::float8 amount FROM wallet_transactions WHERE kind='overage_charge'`,
          )
        ).rows,
      ).toEqual([{ amount: -0.07 }]);
      expect(
        (await dbPool.query('SELECT * FROM turn_commitments')).rowCount,
      ).toBe(0);
      async function submit(content: string, more: object = {}) {
        const result = await app.inject({
          method: 'POST',
          url,
          headers,
          payload: { content, submission_id: randomUUID(), ...more },
        });
        expect(result.statusCode, result.body).toBe(200);
        return result.json().request_id as string;
      }
      const second = await submit('继续追问');
      const old = (await claimTurn())!;
      expect(
        (await loadTurnHistory(old)).history.map((x) => x.content),
      ).toEqual(['A test question', 'Reply from the test model']);
      await dbPool.query(
        "UPDATE agent_requests SET lease_until=now()-interval '1 minute' WHERE request_id=$1",
        [second],
      );
      const replacement = (await claimTurn())!;
      expect(replacement.execution_epoch).toBe(2);
      expect(await renewTurn(old)).toBe(false);
      expect(
        await commitResult(old, {
          type: 'response',
          status: 'success',
          text: '迟到回复',
        }),
      ).toBe(false);
      await cancelTurn(owner, sessionId, response.request_id);
      expect(await renewTurn(replacement)).toBe(true);
      await commitResult(replacement, {
        type: 'response',
        status: 'success',
        text: '你想了解哪个方向？\n- 学习\n- 工作',
        metadata: {
          question_format: 'native',
          questions: nativeChatQuestions([
            { title: '你想了解哪个方向？', options: ['学习', '工作'] },
          ]),
        },
      });
      await deliverTurn((await takeResult())!);
      expect(
        (
          await dbPool.query(
            'SELECT * FROM turn_questions WHERE request_id=$1',
            [second],
          )
        ).rowCount,
      ).toBe(1);
      const third = await submit('工作', {
        interactive_answer: true,
        question_id: second,
      });
      const abandoned = (await claimTurn())!;
      const attemptId = randomUUID();
      const node = {
        ...abandoned.runtime.poolNodes![0],
        apiKey: 'test-model-credential',
      };
      await beginAttempt(abandoned, {
        attemptId,
        node,
        skillIds: [],
        estimatedInput: 1000,
        maxOutput: 1024,
      });
      await dbPool.query(
        "UPDATE agent_requests SET lease_until=now()-interval '1 minute' WHERE request_id=$1",
        [third],
      );
      const interrupt = (await claimTurn())!;
      await executeTurn(interrupt, async () => {
        throw new Error('must not retry');
      });
      const stopped = (await takeResult())!;
      expect(stopped.outcome).toBe('interrupted');
      await deliverTurn(stopped);
      expect(
        (
          await dbPool.query(
            'SELECT attempt_status FROM provider_usage WHERE id=$1',
            [attemptId],
          )
        ).rows[0].attempt_status,
      ).toBe('unknown');
      await finishAttempt(abandoned, {
        attemptId,
        outcome: 'success',
        input: 1000,
        output: 500,
        known: true,
      });
      expect(
        (
          await dbPool.query(
            'SELECT attempt_status FROM provider_usage WHERE id=$1',
            [attemptId],
          )
        ).rows[0].attempt_status,
      ).toBe('success');
      const duplicate = await app.inject({
        method: 'POST',
        url,
        headers,
        payload: {
          content: '其他答案',
          interactive_answer: true,
          question_id: second,
        },
      });
      expect(duplicate.statusCode).toBe(409);
      const cancelId = await submit('停止测试');
      const cancelled = (await claimTurn())!;
      await cancelTurn('wrong-owner', sessionId, cancelId);
      expect(await renewTurn(cancelled)).toBe(true);
      await cancelTurn(owner, sessionId, cancelId);
      expect(await renewTurn(cancelled)).toBe(false);
      await commitResult(cancelled, {
        type: 'response',
        status: 'success',
        text: '不应该写入',
      });
      const cancelledResult = (await takeResult())!;
      expect(cancelledResult.outcome).toBe('user_stop');
      await deliverTurn(cancelledResult);
      expect(
        (
          await dbPool.query(
            "SELECT * FROM messages WHERE content IN ('不应该写入','迟到回复')",
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (await dbPool.query('SELECT * FROM turn_commitments')).rowCount,
      ).toBe(0);
      expect(
        (
          await dbPool.query(
            "SELECT * FROM wallet_transactions WHERE kind='overage_charge'",
          )
        ).rowCount,
      ).toBe(1);
      const stoppingId = await submit('停止重试后的回答');
      const stopping = (await claimTurn())!;
      for (const outcome of ['failure', 'cancelled'] as const) {
        const receipt = randomUUID();
        await beginAttempt(stopping, {
          attemptId: receipt,
          node,
          skillIds: [],
          estimatedInput: 1000,
          maxOutput: 1024,
        });
        if (outcome === 'cancelled')
          await cancelTurn(owner, sessionId, stoppingId);
        await finishAttempt(stopping, {
          attemptId: receipt,
          outcome,
          input: 1000,
          output: 500,
          known: true,
          ...(outcome === 'failure' ? { failureCode: 'network' as const } : {}),
        });
      }
      await commitResult(stopping, undefined);
      const aborted = (await takeResult())!;
      expect(aborted.result?.usage).toMatchObject({
        promptTokens: 1000,
        completionTokens: 500,
      });
      await deliverTurn(aborted);
      const fees = await dbPool.query(
        `SELECT actual_charge_coins::float8 fee FROM billing_request_reservations WHERE request_id=$1`,
        [stoppingId],
      );
      expect(fees.rows[0].fee).toBe(0.07);
      expect(
        (
          await dbPool.query(
            `SELECT sum(input_tokens)::int amount FROM provider_usage WHERE request_id=$1`,
            [stoppingId],
          )
        ).rows[0].amount,
      ).toBe(2000);
      const missing = await submit('六爻报数 38、72，问周五复试');
      const clarify = (await claimTurn())!;
      const completeQuestions = nativeChatQuestions([
        { title: '你已报了 38、72，第三个数是多少？' },
      ])!;
      await executeTurn(clarify, async () => ({
        type: 'response',
        status: 'success',
        text: formatChatQuestions(completeQuestions),
        metadata: { question_format: 'native', questions: completeQuestions },
      }));
      const prompt = (await takeResult())!;
      expect(prompt.result?.text).toContain('38、72');
      await deliverTurn(prompt);
      await submit('19', {
        interactive_answer: true,
        question_id: missing,
        question_answers: [{ question: 1, options: [], text: '19' }],
      });
      const completed = (await claimTurn())!;
      expect(completed.input.userMessage).toBe('19');
      expect(completed.input.questionReply).toEqual([
        { title: completeQuestions[0].title, answer: '19' },
      ]);
      expect(JSON.stringify(await loadTurnHistory(completed))).toContain(
        '六爻报数 38、72，问周五复试',
      );
      await cancelTurn(owner, sessionId, completed.request_id);
      await commitResult(completed, undefined);
      await deliverTurn((await takeResult())!);
      const chapters = Array.from({ length: 18 }, (_, i) => ({
        path: 'chapters/part-' + (i + 1) + '.md',
        content: '延伸阅读第' + (i + 1) + '章',
      }));
      async function publish(name: string, alias: string) {
        const id = await saveSiteSkillDraft({
          name,
          files: [
            { path: 'SKILL.md', content: '测试资料' },
            {
              path: 'chapters/money.md',
              content:
                '# ' + name + '求财篇\n## 占讨债\n有借有还\n\n该章末尾的原文',
            },
            { path: 'other.md', content: '不相关的全文' },
            ...chapters,
          ],
        });
        const {
          rows: [data],
        } = await dbPool.query(
          'SELECT current_revision_id AS revision FROM user_custom_skills WHERE id=$1',
          [id],
        );
        const rev = data.revision as string;
        await configureSkill(id, '六爻', 55, 0, {
          chart: 'iching-paipan',
          isDefault: true,
          aliases: [alias],
        });
        expect(await setPlatformSkillRelease(id, rev)).toBe('released');
        return { id, rev };
      }
      const method = await publish('独立解读甲', '甲先生');
      const before = (await captureCapabilities(dbPool)).skills[0];
      const alternative = await publish('独立解读乙', '乙先生');
      expect((await skillActivity(method.id))?.isDefault).toBe(false);
      expect(await configureSkill(method.id, '六爻', 20, 1)).toBeUndefined();
      expect((await skillActivity(alternative.id))?.isDefault).toBe(true);
      const withdrawingId = await submit('用甲先生的方法看六爻');
      const dependent = (await claimTurn())!;
      expect(dependent.decision).toMatchObject({
        matched: [],
        reason: 'agent',
      });
      expect(dependent.input.capabilities?.skills.map((s) => s.id)).toEqual(
        expect.arrayContaining([method.id, alternative.id]),
      );
      expect(dependent.input.capabilities?.suggestedSkillIds).toEqual([]);
      const ref = dependent.input.capabilities!.skills.find(
        (s) => s.id === method.id,
      )!;
      expect(
        await lookupSkill(
          {
            accountId,
            requestId: dependent.request_id,
            executionId: dependent.execution_id,
            skills: dependent.input.capabilities!.skills,
          },
          ref,
          'SKILL.md',
        ),
      ).toMatchObject([{ path: 'SKILL.md' }]);
      expect(await setPlatformSkillRelease(alternative.id, null)).toBe(
        'removed',
      );
      expect(await renewTurn(dependent)).toBe(true);
      expect(
        await setPlatformSkillRelease(alternative.id, alternative.rev),
      ).toBe('released');
      const dispatch = randomUUID();
      await beginAttempt(dependent, {
        attemptId: dispatch,
        node,
        skillIds: [method.id],
        estimatedInput: 500,
        maxOutput: 1024,
      });
      expect(await setPlatformSkillRelease(method.id, null)).toBe('removed');
      expect(await setPlatformSkillRelease(method.id, method.rev)).toBe(
        'released',
      );
      const replacementSkill = (await captureCapabilities(dbPool)).skills.find(
        (x) => x.id === method.id,
      );
      expect(replacementSkill?.generation).not.toBe(before.generation);
      expect(await renewTurn(dependent)).toBe(false);
      await finishAttempt(dependent, {
        attemptId: dispatch,
        outcome: 'success',
        input: 1000,
        output: 500,
        known: true,
      });
      await commitResult(dependent, {
        type: 'response',
        status: 'success',
        text: '旧授权回写',
      });
      const withdrawn = (await takeResult())!;
      expect(withdrawn.outcome).toBe('withdrawn');
      await deliverTurn(withdrawn);
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM wallet_transactions WHERE request_id=$1',
            [withdrawingId],
          )
        ).rowCount,
      ).toBe(0);
      expect(
        (
          await dbPool.query(
            "SELECT 1 FROM messages WHERE content='旧授权回写'",
          )
        ).rowCount,
      ).toBe(0);
      await submit('讲个笑话');
      const ordinary = (await claimTurn())!;
      expect(ordinary.input.capabilities?.suggestedSkillIds).toEqual([]);
      expect(ordinary.input.capabilities?.skills.map((s) => s.id)).toEqual(
        expect.arrayContaining([method.id, alternative.id]),
      );
      await setPlatformSkillRelease(method.id, null);
      expect(await renewTurn(ordinary)).toBe(true);
      await cancelTurn(owner, sessionId, ordinary.request_id);
      await commitResult(ordinary, undefined);
      await deliverTurn((await takeResult())!);
      const legacy = response.request_id;
      const raw =
        '正文'.repeat(130) +
        '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="create_paipan">userConfirmed';
      await dbPool.query(
        `UPDATE messages SET content=$2 WHERE id=(SELECT final_message_id FROM agent_result_deliveries WHERE request_id=$1)`,
        [legacy, raw],
      );
      const oldReceipt = (
        await app.inject({ url: snapshotUrl, headers })
      ).json();
      expect(oldReceipt).toMatchObject({
        outcome: 'invalid_output',
        message: {
          metadata: {
            kind: 'error',
            outcome: 'invalid_output',
            actual_charge_coins: 0.07,
          },
        },
      });
      expect(JSON.stringify(oldReceipt)).not.toMatch(/DSML|userConfirmed/);
      expect(
        await getConversationLogSummaries(accountId, 1, undefined, {
          requestId: legacy,
          result: 'success',
        }),
      ).toEqual([]);
      expect(
        await getConversationLogSummaries(accountId, 1, undefined, {
          requestId: legacy,
          result: 'failed',
        }),
      ).toMatchObject([
        {
          reason: 'invalid_output',
          outcome: 'failed',
          charged_coins: 0.07,
          reply: '回复格式异常，未交付有效内容。',
        },
      ]);
      const drawId = await submit('随机给我一个六爻卦');
      const draw = (await claimTurn())!;
      expect(draw.request_id).toBe(drawId);
      expect(JSON.stringify(await loadTurnHistory(draw))).not.toContain('DSML');
      script.push(
        {
          name: 'create_paipan',
          args: {
            mode: 'create',
            skill: 'iching-paipan',
            input: { method: 'dayan' },
          },
        },
        '已用大衍法起卦。',
      );
      await executeTurn(draw, runSharedTurn);
      expect(requests).toHaveLength(2);
      expect(requests[0].messages.at(-1)).toMatchObject({
        role: 'user',
        content: '随机给我一个六爻卦',
      });
      expect(JSON.stringify(requests[1].messages.at(-1))).toContain(
        '爻码自下而上',
      );
      const saved = (await takeResult())!;
      expect(saved).toMatchObject({
        outcome: 'success',
        metrics: { attempts: 2 },
      });
      await deliverTurn(saved);
      await deliverTurn(saved);
      const refreshed = (
        await app.inject({ url, headers })
      ).json<SessionMessageListResponseDto>();
      expect(refreshed.processing).toBe(false);
      expect(JSON.stringify(refreshed)).not.toMatch(/DSML|userConfirmed/);
      const receipts = refreshed.messages.filter(
        (m) => m.metadata?.request_id === drawId && m.is_bot_message,
      );
      expect(
        receipts.filter((m) => m.metadata?.kind === 'board_result'),
      ).toHaveLength(1);
      expect(
        receipts.filter((m) => m.metadata?.kind === 'final'),
      ).toMatchObject([
        {
          content: '已用大衍法起卦。',
          metadata: { actual_charge_coins: 0.14 },
        },
      ]);
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM provider_usage WHERE request_id=$1',
            [drawId],
          )
        ).rowCount,
      ).toBe(2);
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM wallet_transactions WHERE request_id=$1',
            [drawId],
          )
        ).rowCount,
      ).toBe(1);
      expect(
        (
          await dbPool.query(
            `SELECT f.content,b.actual_charge_coins::float8 cost FROM agent_result_deliveries d
          JOIN messages f ON f.id=d.final_message_id AND f.account_id=d.account_id
          JOIN billing_request_reservations b ON b.request_id=d.request_id WHERE d.request_id=$1`,
            [legacy],
          )
        ).rows,
      ).toEqual([{ content: raw, cost: 0.07 }]);
      const qid = await submit('起一个奇门盘');
      script.push({
        name: 'ask_user',
        args: {
          questions: [
            {
              title: '这个奇门盘用哪种盘式？',
              options: ['转盘（常用时家奇门）', '鸣法飞盘'],
            },
            {
              title: '起局时间用哪一个？',
              options: ['就用现在（2026-12-26 23:30）', '我另给一个时间'],
            },
          ],
        },
      });
      await executeTurn((await claimTurn())!, runSharedTurn);
      const asked = (await takeResult())!;
      expect(
        (
          await dbPool.query(
            'SELECT input_tokens::int,cache_read_tokens::int,output_tokens::int FROM provider_usage WHERE request_id=$1',
            [qid],
          )
        ).rows,
      ).toEqual([
        { input_tokens: 1000, cache_read_tokens: 750, output_tokens: 500 },
      ]);
      expect(asked.result?.metadata).toMatchObject({
        question_format: 'native',
        questions: expect.any(Array),
      });
      await deliverTurn(asked);
      await deliverTurn(asked);
      const card = (await readTurn(owner, sessionId, qid))?.message;
      expect(card?.metadata).toMatchObject({
        question_id: qid,
        actual_charge_coins: 0.07,
        billing_status: 'settled',
      });
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM wallet_transactions WHERE request_id=$1',
            [qid],
          )
        ).rowCount,
      ).toBe(1);
      const confirmedId = await submit(
        '这个奇门盘用哪种盘式？ 转盘（常用时家奇门）\n起局时间用哪一个？ 就用现在（2026-12-26 23:30）',
        {
          interactive_answer: true,
          question_id: qid,
          question_answers: [1, 2].map((question) => ({
            question,
            options: [1],
            text: '',
          })),
        },
      );
      const confirmed = (await claimTurn())!;
      expect(confirmed.input.questionReply).toHaveLength(2);
      script.push(
        {
          name: 'create_paipan',
          args: {
            mode: 'create',
            skill: 'qimen-paipan',
            input: {
              panType: '转盘',
              solarDate: '2026-12-26',
              hour: 23,
              minute: 30,
            },
          },
        },
        '奇门转盘已排好。',
      );
      await executeTurn(confirmed, runSharedTurn);
      const qm = (await takeResult())!;
      expect(qm.request_id).toBe(confirmedId);
      expect(qm.outcome).toBe('success');
      expect(qm.decision).toMatchObject({
        chart: 'qimen-paipan',
        boardOrigin: 'created',
      });
      expect(qm.result?.metadata).not.toMatchObject({
        questions: expect.any(Array),
      });
      expect(JSON.stringify(requests.at(-2)?.messages.at(-1))).toContain(
        '2026-12-26 23:30',
      );
      const qmReceipt = JSON.stringify(requests.at(-1)?.messages.at(-1));
      expect(qmReceipt).toContain('值符星宫：天禽（坤宫）');
      expect(qmReceipt).toContain('值使门宫：死门（兑宫）');
      expect(qmReceipt).not.toContain('artifactDataTruncated');
      await deliverTurn(qm);
      await deliverTurn(qm);
      const qmRows = await dbPool.query(
        `SELECT result_id,m.tool_context::jsonb->0->'artifactData'->'值符值使' AS markers
          FROM conversation_actions c JOIN messages m ON m.id=c.result_id
          WHERE c.request_id=$1 AND c.kind='chart'`,
        [confirmedId],
      );
      expect(qmRows.rowCount).toBe(1);
      expect(qmRows.rows[0].markers).toMatchObject({
        值符星宫: ['禽', '坤'],
        值使门宫: ['死', '兑'],
      });
      const failed = await submit('再给我排一张指定时间的奇门盘');
      script.push(
        {
          name: 'create_paipan',
          args: { mode: 'create', skill: 'qimen-paipan', input: { hour: 23 } },
        },
        '误说成功',
      );
      await executeTurn((await claimTurn())!, runSharedTurn);
      const failure = (await takeResult())!;
      expect(failure.outcome).toBe('invalid_chart');
      await deliverTurn(failure);
      expect(
        (await readTurn(owner, sessionId, failed))?.message?.metadata,
      ).toMatchObject({ kind: 'error', billing_status: 'waived' });
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM wallet_transactions WHERE request_id=$1',
            [failed],
          )
        ).rowCount,
      ).toBe(0);
      expect(script).toEqual([]);
      await dbPool.query(
        'UPDATE chat_sessions SET memory_context_generation=memory_context_generation+1 WHERE id=$1',
        [sessionId],
      );
      const topic = await submit('财运');
      const cleared = (await claimTurn())!;
      expect((await loadTurnHistory(cleared)).history).toEqual([]);
      const start = requests.length;
      script.push(
        { name: 'read', args: { path: 'K1/chapters/money.md' } },
        { name: 'grep', args: { query: '回款' } },
        { name: 'read', args: { path: 'K1/SKILL.md' } },
        ...chapters.map(({ path }) => ({
          name: 'read',
          args: { path: 'K1/' + path },
        })),
        '查到了求财与回款的资料。',
      );
      await executeTurn(cleared, runSharedTurn);
      const searched = (await takeResult())!;
      expect(searched.outcome).toBe('success');
      const stepNames = (
        await dbPool.query(
          `SELECT event->>'tool_name' AS name FROM turn_steps
        WHERE request_id=$1 AND event->>'tool_status'='completed' ORDER BY step_no`,
          [topic],
        )
      ).rows.map((row) => row.name);
      expect(stepNames).toEqual([
        'grep',
        'read',
        'grep',
        'read',
        ...chapters.map(() => 'read'),
      ]);
      expect(searched.result?.metadata).toMatchObject({
        steps: 22,
        operations: 21,
      });
      expect(searched.result?.usage?.totalTokens).toBe(22 * 1500);
      expect(JSON.stringify(requests.at(-1)?.messages.at(-1))).toContain(
        '延伸阅读第18章',
      );
      await deliverTurn(searched);
      const delivered = (await readTurn(owner, sessionId, topic))?.message;
      expect(delivered?.content).toContain('查到了求财与回款的资料。');
      expect(delivered?.metadata?.steps?.map((s) => s.tool_name)).toEqual(
        stepNames,
      );
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM wallet_transactions WHERE request_id=$1',
            [topic],
          )
        ).rowCount,
      ).toBe(1);
      const initial = requests[start].messages;
      expect(initial.at(-1)).toMatchObject({ role: 'user', content: '财运' });
      const guide = JSON.stringify(initial.filter((m) => m.role === 'system'));
      expect(guide).toContain('独立解读乙求财篇');
      expect(guide).not.toMatch(/独立解读甲求财篇|不相关的全文|该章末尾的原文/);
      expect(JSON.stringify(requests[start + 1].messages.at(-1))).toContain(
        '该章末尾的原文',
      );
      expect(JSON.stringify(requests[start + 2].messages.at(-1))).toContain(
        '占讨债',
      );
      expect(
        (
          await dbPool.query(
            'SELECT 1 FROM conversation_actions WHERE request_id=$1',
            [topic],
          )
        ).rowCount,
      ).toBe(0);
    } finally {
      provider.closeAllConnections();
      provider.close();
      await closeAgentDb();
      await app.close();
      broker.host?.disconnect();
      broker.host = undefined;
      await closeDbPool();
      await setup.query(`DROP DATABASE IF EXISTS "${database}"`);
      await setup.end();
      vi.unstubAllEnvs();
    }
  }, 15000);
});
