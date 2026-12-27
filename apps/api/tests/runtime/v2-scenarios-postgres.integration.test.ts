import { turnMemory } from '#modules/memory/references';
import { getMatter, changeMatter, listMatters } from '#modules/chat/journal';
import { changeBookmark } from '#modules/chat/bookmarks';
import { searchOwnedBoards } from '#modules/chat/board-search';
import { createQuestionTool } from '../../../agent-runtime/src/pi-runtime/question-tool.js';
import { currentCastFacts } from '../../../agent-runtime/src/pi-runtime/turn-prompt.js';
import {
  grantBonusBalance,
  getVisibleWalletTransactionsByUserId,
  adjustUserPurchasedBalance,
} from '#infrastructure/repositories/wallet-repository';
import { MAX_OVERDRAFT_COINS } from '#infrastructure/config';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, it, expect, describe, vi } from 'vitest';
import { type ResponseIpcPayload } from '@fateclaw/contracts/agent';
import {
  readHexagram,
  type ChatQuestion,
  nativeChatQuestions,
  formatChatQuestions,
} from '@fateclaw/contracts/chat';
import { closeDbPool, initDbPool } from '#infrastructure/db-pool';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import { createChatSession } from '#infrastructure/repositories/chat-repository';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';
import { sendOwnedChatSessionMessage } from '#modules/chat/chat-session-turn';
import { submitTurnOnce } from '#modules/chat/chat-submission';
import { memoryStatementText } from '#modules/memory/domain';
import {
  createManualMemory,
  forgetManualMemory,
  getMemorySettings,
  listMemory,
  updateMemorySettings,
} from '#modules/memory/service';
import {
  claimTurn,
  commitResult,
  takeResult,
  type SharedTurn,
} from '#runtime/turns/queue';
import { deliverTurn } from '#runtime/turns/deliver';
import { executeTurn } from '#runtime/turns/worker';
import { createHost } from '#runtime/turns/host';
import { beginAttempt, finishAttempt } from '#runtime/turns/gateway';
import { loadTurnHistory, projectHistory } from '#runtime/turns/context';
import { readTurn } from '#runtime/turns/snapshot';
import {
  bindLoginDraft,
  stageLoginDraft,
  takeLoginDraft,
} from '../../../web/features/chat/login-handoff.js';
import {
  turnInstructions,
  questionBlockReason,
} from '../../../agent-runtime/src/pi-runtime/turn-prompt.js';
import { modelSettingsRoutes } from '#interfaces/http/model-settings-routes';
import Fastify from 'fastify';

vi.mock('#infrastructure/logger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), debug: vi.fn(), info: vi.fn() },
}));
vi.mock('#modules/system/system-config', async (original) => ({
  ...(await original<typeof import('#modules/system/system-config')>()),
  getUserModelSettingsOverview: async () => ({ mode: 'metered' }),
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
    secret: 'synthetic',
    contextWindowTokens: 128000,
    maxOutputTokens: 1000,
    poolNodes: [
      {
        modelConfigId: 'scenario',
        revision: 1,
        model: 'transport',
        piApi: 'openai-completions',
        authMode: 'openai_api_key',
        apiKey: 'synthetic',
        providerKey: 'offline',
        weight: 1,
      },
    ],
    inputTokenPricePerMillionCoins: 10,
    outputTokenPricePerMillionCoins: 20,
  }),
}));

const spec = JSON.parse(
  readFileSync(
    new URL('../../../../docs/letfate/scenarios.json', import.meta.url),
    'utf8',
  ),
) as {
  clock: string;
  cases: { id: string; area: string; steps: string[] }[];
};
const root = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;
const name = 'test_scenarios_' + randomUUID().replaceAll('-', '');
const answer = (text = '本轮已完成'): ResponseIpcPayload => ({
  status: 'success',
  type: 'response',
  text,
});
const registered = new Set<string>();

describe.skipIf(!root)('LetFate V2 executable scenarios', () => {
  let control: pg.Pool;
  let db: pg.Pool;
  beforeAll(async () => {
    const url = new URL(root!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname))
      throw new Error('Only a disposable local database is supported');
    control = new pg.Pool({ connectionString: root });
    await control.query('CREATE DATABASE "' + name + '"');
    url.pathname = '/' + name;
    db = initDbPool(url.href);
    const client = await db.connect();
    try {
      await runDatabaseMigrations(client);
    } finally {
      client.release();
    }
    await db.query(`INSERT INTO official_model_configs(id,model_key,pi_api,display_name,model_name,enabled)
     VALUES('scenario','scenario','openai-completions','test','transport',true);
     INSERT INTO official_model_pool_nodes(model_config_id,pool_id) VALUES('scenario','default');
     UPDATE official_model_pool_settings SET enabled=true WHERE id='default';
     UPDATE memory_control SET enabled=true WHERE id='default'`);
    await db.query(
      `INSERT INTO skill_global_config(skill_name,globally_enabled)
     SELECT unnest($1::text[]),true ON CONFLICT(skill_name) DO UPDATE SET globally_enabled=true`,
      [listPaipanRegistry().map((x) => x.name)],
    );
  }, 20000);
  afterAll(async () => {
    await closeDbPool();
    if (control) {
      await control.query('DROP DATABASE IF EXISTS "' + name + '"');
      await control.end();
    }
  });
  let user: string, session: string;
  async function open(suffix: string, temporary = false) {
    session = (temporary ? 'session-temp-' : 'session-') + suffix;
    await createChatSession({
      id: session,
      userId: user,
      accountId: 'web:' + user,
      title: 'test',
    });
  }
  async function receive(
    content: string,
    options: Partial<Parameters<typeof sendOwnedChatSessionMessage>[2]> = {},
  ) {
    const result = await sendOwnedChatSessionMessage(user, session, {
      inputKind: 'normal',
      content,
      ...options,
    });
    if (!result.ok) throw new Error(result.error);
    const row = (await claimTurn())!;
    expect(row.request_id).toBe(result.data.request_id);
    return row;
  }
  async function finish(
    row: SharedTurn,
    reply: ResponseIpcPayload | undefined = answer(),
    failed = false,
  ) {
    if (failed) await commitResult(row, undefined, 'invalid_chart');
    else await commitResult(row, reply);
    return deliver(row);
  }
  async function deliver(row: SharedTurn) {
    const ready = (await takeResult())!;
    expect(ready.request_id).toBe(row.request_id);
    await deliverTurn(ready);
    return ready;
  }
  const methodCard = [
    { title: '你想用哪种方式起卦？', options: ['报数', '大衍', '略筮'] },
  ];
  const lastNumber = [{ title: '你已报了 38、72，第三个数是多少？' }];
  async function ask(
    row: SharedTurn,
    questions: Parameters<
      ReturnType<typeof createQuestionTool>['execute']
    >[1]['questions'] = methodCard,
  ) {
    const run = vi.fn(async () => {
      let data: ResponseIpcPayload | undefined;
      const tool = createQuestionTool((text, items: ChatQuestion[]) => {
        data = {
          ...answer(text),
          metadata: { question_format: 'native', questions: items },
        };
      });
      await tool.execute('ask', { questions });
      return data!;
    });
    await executeTurn(row, run);
    expect(run).toHaveBeenCalledOnce();
    const ready = await deliver(row);
    expect(ready.result?.metadata).toMatchObject({ question_format: 'native' });
    const stored = await db.query(
      'SELECT * FROM turn_questions WHERE request_id=$1',
      [row.request_id],
    );
    expect(stored.rowCount).toBe(1);
    expect(
      (
        await db.query('SELECT * FROM provider_usage WHERE request_id=$1', [
          row.request_id,
        ])
      ).rowCount,
    ).toBe(0);
    return ready;
  }
  const three = { method: 'three', numbers: [38, 72, 19] };
  async function cast(
    row: SharedTurn,
    input: Record<string, unknown> = three,
    skill = 'iching-paipan',
  ) {
    const { host } = createHost(row, new AbortController());
    const invoke = () =>
      host.paipan({
        mode: 'create',
        input,
        skill,
        toolCallId: randomUUID(),
      });
    const [first, retry] = await Promise.all([invoke(), invoke()]);
    expect(first).toEqual(retry);
    if (!first.ok) throw new Error(first.error);
    if (first.mode !== 'create') throw new Error('Missing board');
    expect(
      (
        await db.query(
          'SELECT * FROM conversation_actions WHERE request_id=$1 AND kind=$2',
          [row.request_id, 'chart'],
        )
      ).rowCount,
    ).toBe(1);
    return first.board;
  }
  async function charge(
    row: SharedTurn,
    outcome: 'success' | 'failure' = 'success',
  ) {
    const attemptId = randomUUID();
    const node = { ...row.runtime.poolNodes![0], apiKey: 'synthetic' };
    await beginAttempt(row, {
      attemptId,
      node,
      skillIds: [],
      estimatedInput: 2500,
      maxOutput: 1000,
    });
    await finishAttempt(row, {
      attemptId,
      outcome,
      input: 2000,
      output: 500,
      known: true,
    });
  }
  async function wallet() {
    return (
      await db.query(
        `SELECT amount_coins::float8 amount FROM wallet_transactions WHERE user_id=$1 AND kind='overage_charge'`,
        [user],
      )
    ).rows.map((x) => x.amount);
  }
  async function enable(learning_enabled = true) {
    const settings = await getMemorySettings(user);
    await updateMemorySettings(user, {
      revision: settings.revision,
      learning_enabled,
      recall_enabled: learning_enabled,
      chat_editing_enabled: learning_enabled,
    });
  }
  const respond = (id: string) => ({ interactiveAnswer: true, questionId: id });
  const example = (id: string, run: (steps: string[]) => Promise<void>) => {
    const item = spec.cases.find((x) => x.id === id);
    if (!item || registered.has(id))
      throw new Error('Unknown or repeated scenario ' + id);
    registered.add(id);
    it(
      id + ' ' + item.area,
      async () => {
        user = 'test-' + id;
        await db.query(
          'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
          [user],
        );
        await open(id, id === 'M03');
        try {
          await run(item.steps);
          expect(
            (
              await db.query(
                'SELECT * FROM turn_commitments WHERE user_id=$1',
                [user],
              )
            ).rowCount,
          ).toBe(0);
        } finally {
          await db.query(
            "UPDATE agent_requests SET state='completed' WHERE owner_user_id=$1 AND state<>'completed'",
            [user],
          );
          vi.unstubAllGlobals();
        }
      },
      10000,
    );
  };

  example('L01', async ([text]) => {
    const row = await receive(text);
    const board = await cast(row);
    expect(readHexagram(board)).toMatchObject({
      code: '688878',
      moving: ['初爻'],
    });
    const facts = currentCastFacts({ sessionBoardContexts: [board] });
    expect(facts).toContain('共 1 个动爻，初爻发动。其余 5 爻静');
    expect(facts).toContain('世在三爻，应在上爻');
    expect(
      currentCastFacts({
        sessionBoardContexts: [{ ...board, source: 'user_pasted_board' }],
      }),
    ).toBeUndefined();
    expect(board.artifactData).toMatchObject({
      yaoString: '688878',
      benGua: { guaName: '比' },
      zhiGua: { guaName: '屯' },
    });
    await finish(row);
  });
  example('L02', async ([start, numbers, last]) => {
    const first = await ask(await receive(start));
    const second = await ask(
      await receive(numbers, respond(first.request_id)),
      lastNumber,
    );
    expect(second.result?.text).toContain('38、72');
    const final = await receive(last, respond(second.request_id));
    expect(final.input.userMessage).toBe(last);
    expect(JSON.stringify(await loadTurnHistory(final))).toContain('复试');
    expect((await cast(final)).artifactData).toMatchObject({
      yaoString: '688878',
    });
    await finish(final);
  });
  example('L03', async ([start, stop]) => {
    const first = await ask(await receive(start));
    const changed = await receive(stop, respond(first.request_id));
    expect(changed.input.userMessage).toBe(stop);
    expect(changed.decision).not.toHaveProperty('chartRequest');
    await finish(changed);
  });
  example('L04', async ([text]) => {
    const row = await receive(text);
    expect(row.input.userMessage).toBe(text);
    expect(
      (await cast(row, { method: 'manual', yao: '688878' })).artifactData,
    ).toMatchObject({
      yaoString: '688878',
    });
    await finish(row);
  });
  example('L05', async ([text]) => {
    const row = await receive(text);
    const first = await cast(row, { method: 'dayan' });
    const second = await cast(row, { method: 'dayan' });
    expect(first).toEqual(second);
    await charge(row);
    const saved = await finish(row);
    await deliverTurn(saved);
    expect(await wallet()).toEqual([-0.03]);
  });
  example('L06', async ([follow, redraw]) => {
    const previous = await receive('六爻报数38 72 19');
    const board = await cast(previous);
    await finish(previous);
    const question = await receive(follow);
    expect(question.input.sessionBoardContexts?.[0].sourceMessageId).toBe(
      board.sourceMessageId,
    );
    expect(question.input.userMessage).toBe(follow);
    await finish(question);
    const fresh = await receive(redraw);
    expect((await cast(fresh, { method: 'dayan' })).sourceMessageId).not.toBe(
      board.sourceMessageId,
    );
    await finish(fresh);
  });
  example('Q01', async ([text]) => {
    const row = await receive(text);
    await db.query(
      'UPDATE agent_requests SET created_at=$2 WHERE request_id=$1',
      [row.request_id, new Date(spec.clock)],
    );
    const result = await cast(row, {}, 'qimen-paipan');
    expect(result.artifactData).toMatchObject({
      排局: '阳七局中',
      值符值使: { 值符星宫: ['英', '震'], 值使门宫: ['景', '离'] },
    });
    await finish(row);
  });
  example('Q02', async ([text, year]) => {
    const first = await ask(await receive(text), [
      { title: '是哪一年？', field: 'year' },
    ]);
    const row = await receive(year, respond(first.request_id));
    expect(row.input.userMessage).toBe(year);
    expect(JSON.stringify(await loadTurnHistory(row))).toContain(text);
    const result = await cast(
      row,
      { panType: '鸣法', solarDate: '2024-12-13', hour: 9, minute: 31 },
      'qimen-paipan',
    );
    expect(result.artifactData).toMatchObject({ 盘式: '鸣法' });
    await finish(row);
  });
  example('Q03', async ([text, which]) => {
    const a = await receive('按2024年12月13日9点31分起个奇门转盘');
    const first = await cast(
      a,
      { solarDate: '2024-12-13', hour: 9, minute: 31 },
      'qimen-paipan',
    );
    await finish(a);
    const b = await receive('按2024年12月14日9点31分起个奇门转盘');
    await cast(
      b,
      { solarDate: '2024-12-14', hour: 9, minute: 31 },
      'qimen-paipan',
    );
    await finish(b);
    expect(text).toBeTruthy();
    const row = await receive(which, {
      selectedBoardMessageId: first.sourceMessageId,
    });
    expect(row.input.sessionBoardContexts).toHaveLength(2);
    expect(row.input.sessionBoardContexts?.[0]).toMatchObject({
      sourceMessageId: first.sourceMessageId,
      isCurrent: true,
      selectedByUser: true,
    });
    await finish(row);
  });
  example('C01', async ([text]) => {
    const row = await receive(text);
    expect(row.decision.matched).toEqual([]);
    expect(row.input.userMessage).toBe(text);
    expect(row.input.capabilities?.suggestedSkillIds).toEqual([]);
    expect(
      questionBlockReason(
        row.input as Parameters<typeof questionBlockReason>[0],
      ),
    ).toBeUndefined();
    expect(memoryStatementText(text).trim()).toBe('');
    await finish(row);
  });
  example('C02', async ([relative, self]) => {
    const mine = await receive('六爻报数38 72 19');
    const original = await cast(mine);
    await finish(mine);
    expect(memoryStatementText(relative + '，我姐姐在南京工作。').trim()).toBe(
      '',
    );
    const request = await receive(relative);
    expect(request.input.userMessage).toBe(relative);
    expect(request.input.sessionBoardContexts?.[0].selectedByUser).toBeFalsy();
    expect(request.decision.matched).toEqual([]);
    await finish(request);
    const other = await receive('六爻报数11 12 13，问姐姐的工作');
    await cast(other, { method: 'three', numbers: [11, 12, 13] });
    await finish(other);
    const follow = await receive(self, {
      selectedBoardMessageId: original.sourceMessageId,
    });
    expect(follow.input.sessionBoardContexts?.[0].sourceMessageId).toBe(
      original.sourceMessageId,
    );
    await finish(follow);
  });
  example('C03', async ([text]) => {
    const row = await receive('六爻报数 38 72 19');
    const board = await cast(row);
    await finish(row);
    user = 'other-owner';
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open('different');
    const wrong = await sendOwnedChatSessionMessage(user, session, {
      inputKind: 'normal',
      content: text,
      selectedBoardMessageId: board.sourceMessageId,
    });
    expect(wrong).toMatchObject({ ok: false, statusCode: 404 });
    expect(await readTurn(user, row.session_id, row.request_id)).toBeNull();
  });
  example('C04', async ([text]) => {
    const row = await receive('六爻报数 38 72 19');
    await cast(row);
    await finish(row);
    const pastedBoard = {
      category: '六爻',
      content: '初爻到上爻为 688878',
      question: text,
    };
    const source = await receive(text, {
      inputKind: 'user_pasted_board',
      pastedBoard,
    });
    expect(source.input.sessionBoardContexts?.[0]).toMatchObject({
      source: 'user_pasted_board',
      isCurrent: true,
      promptText: pastedBoard.content,
    });
    await finish(source);
  });
  example('C05', async ([ambiguous, next]) => {
    const a = await receive('按2024年12月13日9点起个奇门转盘');
    const first = await cast(
      a,
      { solarDate: '2024-12-13', hour: 9, minute: 31 },
      'qimen-paipan',
    );
    await finish(a);
    const b = await receive(ambiguous, {
      selectedBoardMessageId: first.sourceMessageId,
    });
    expect(b.input.sessionBoardContexts?.[0].selectedByUser).toBe(true);
    expect(
      await createHost(b, new AbortController()).host.paipan({
        mode: 'create',
        skill: 'qimen-paipan',
        input: {},
        toolCallId: 'retry',
      }),
    ).toMatchObject({ ok: false, code: 'PAIPAN.CALL_CONFLICT' });
    await finish(b);
    const c = await receive(next);
    const changed = await cast(
      c,
      { solarDate: '2024-12-13', hour: 12 },
      'qimen-paipan',
    );
    await finish(c);
    expect(changed.sourceMessageId).not.toBe(first.sourceMessageId);
    expect(
      (
        await db.query(
          "SELECT count(*)::int n FROM messages WHERE session_id=$1 AND metadata->>'kind'='board_result'",
          [session],
        )
      ).rows[0].n,
    ).toBe(2);
  });
  example('R01', async ([text]) => {
    const input = { inputKind: 'normal' as const, content: text };
    const identity = {
      userId: user,
      sessionId: session,
      submissionId: randomUUID(),
      input,
    };
    const accept = vi.fn(
      (reservedRequestId: string, submission: { id: string; hash: string }) =>
        sendOwnedChatSessionMessage(user, session, input, {
          reservedRequestId,
          submission,
        }),
    );
    const first = await submitTurnOnce(identity, accept);
    expect(first.ok).toBe(true);
    const row = (await claimTurn())!;
    const board = await cast(row);
    await db.query(
      "UPDATE agent_requests SET lease_until=now()-interval '1 second' WHERE request_id=$1",
      [row.request_id],
    );
    const resume = (await claimTurn())!;
    expect(resume.execution_epoch).toBe(2);
    expect((await cast(resume)).sourceMessageId).toBe(board.sourceMessageId);
    await charge(resume);
    await finish(resume);
    const repeated = await submitTurnOnce(identity, accept);
    expect(repeated).toMatchObject({
      ok: true,
      data: { request_id: row.request_id, accepted: true },
    });
    expect(accept).toHaveBeenCalledOnce();
    expect(await wallet()).toEqual([-0.03]);
  });
  it('binds a chart form to the stored question and uses its inputs even if the model proposes other values', async () => {
    user = 'form-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const prompt = await receive('填写盘面参数');
    const card = await ask(prompt, [
      { title: '请填写手动六爻？', field: 'iching-paipan' },
    ]);
    const questionAnswers = [
      {
        question: 1,
        options: [],
        text: JSON.stringify({ method: 'manual', yao: '688878' }),
      },
    ];
    const opts = { ...respond(card.request_id), questionAnswers };
    expect(
      (
        await sendOwnedChatSessionMessage(user, session, {
          content: '参数不符',
          inputKind: 'normal',
          ...opts,
        })
      ).ok,
    ).toBe(false);
    const row = await receive('六爻 · 方式 手动录入，爻码 688878', opts);
    expect(row.input.formChart?.input.yao).toBe('688878');
    const board = await cast(row, { method: 'manual', yao: '786877' });
    expect((board.artifactData as { yaoString: string }).yaoString).toBe(
      '688878',
    );
    await finish(row);
  });
  it('waives conflicting marked assertions without delivering them and retains the exact original for a retry', async () => {
    user = 'fact-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const castTurn = await receive('六爻');
    const board = await cast(castTurn);
    await finish(castTurn);
    const row = await receive('解读', {
      selectedBoardMessageId: board.sourceMessageId,
    });
    await charge(row);
    const result = await finish(row, {
      ...answer('本卦为**风雷益**。'),
      metadata: {
        reading: { format: 'ink-v1', boardMessageId: board.sourceMessageId },
      },
    });
    expect(result.outcome).toBe('fact_conflict');
    expect(result.result?.metadata).toMatchObject({
      billing_status: 'waived',
      fact_field: '本卦',
      retry_board_message_id: board.sourceMessageId,
    });
    expect(
      (await readTurn(user, session, row.request_id))?.message?.content,
    ).not.toContain('风雷益');
    expect(await wallet()).toEqual([]);
  });
  example('R02', async ([text]) => {
    const row = await receive(text);
    const host = createHost(row, new AbortController());
    const result = await host.host.paipan({
      mode: 'create',
      skill: 'iching-paipan',
      input: { method: 'manual', yao: '123' },
      toolCallId: 'test',
    });
    expect(result).toMatchObject({ ok: false, code: 'PAIPAN.PARAM_INVALID' });
    expect(host.reason()).toBe('invalid_chart');
    expect((await finish(row, undefined, true)).result?.text).toContain(
      '检查排盘信息',
    );
    expect(await wallet()).toEqual([]);
  });
  example('R03', async ([text]) => {
    const row = await receive('六爻报数38 72 19');
    const board = await cast(row);
    await charge(row);
    await commitResult(row, undefined, 'interrupted');
    await deliver(row);
    expect(
      (await readTurn(user, session, row.request_id))?.message?.metadata,
    ).toMatchObject({
      billing_status: 'waived',
      retry_board_message_id: board.sourceMessageId,
    });
    expect(await wallet()).toEqual([]);
    const retry = await receive(text, {
      selectedBoardMessageId: board.sourceMessageId,
    });
    expect(retry.input.sessionBoardContexts?.[0].sourceMessageId).toBe(
      board.sourceMessageId,
    );
    expect(retry.request_id).not.toBe(row.request_id);
    expect(retry.decision.boardOrigin).toBe('selected');
    expect(
      await createHost(retry, new AbortController()).host.paipan({
        mode: 'create',
        skill: 'iching-paipan',
        input: three,
        toolCallId: 'recast',
      }),
    ).toMatchObject({ ok: false, code: 'PAIPAN.CALL_CONFLICT' });
    await charge(retry);
    await finish(retry);
    expect(
      (
        await db.query(
          "SELECT 1 FROM messages WHERE session_id=$1 AND metadata->>'kind'='board_result'",
          [session],
        )
      ).rowCount,
    ).toBe(1);
    expect(await wallet()).toEqual([-0.03]);
  });
  example('R04', async ([text]) => {
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => storage.get(key),
      setItem: (key: string, v: string) => storage.set(key, v),
      removeItem: (key: string) => storage.delete(key),
    });
    const previewId = randomUUID();
    expect(
      stageLoginDraft(text, {
        previewId,
        expiresAt: new Date(Date.now() + 60000).toISOString(),
      }),
    ).toBe(true);
    bindLoginDraft(user);
    expect(takeLoginDraft(user)).toMatchObject({ question: text, previewId });
    expect(takeLoginDraft(user)).toBeNull();
    expect(await wallet()).toEqual([]);
  });
  it('rehydrates only the original active memory versions and honors one-turn opt-out', async () => {
    user = 'mem-receipt-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    await enable();
    const item = await createManualMemory(user, { content: '我在苏州做设计' });
    const row = await receive('我在哪工作');
    const ref = { kind: 'item', id: item.id, revision: item.revision };
    await finish(row, { ...answer(), metadata: { memory_references: [ref] } });
    const result = await turnMemory(user, row.request_id);
    expect(result.excerpts[0]?.text).toBe(item.content);
    await expect(turnMemory('other', row.request_id)).rejects.toMatchObject({
      statusCode: 404,
    });
    await forgetManualMemory(user, item.id, item.revision);
    expect((await turnMemory(user, row.request_id)).excerpts).toEqual([]);
    const off = await receive('我住在宁波', { skipMemory: true });
    expect(off.memory_scope).toMatchObject({
      learningEnabled: false,
      recallEnabled: false,
      chatEditingEnabled: false,
      ownerAudience: false,
    });
    expect(
      (
        await db.query('SELECT id FROM memory_sources WHERE message_id=$1', [
          off.user_message_id,
        ])
      ).rowCount,
    ).toBe(0);
    await finish(off);
    const on = await receive('下轮恢复');
    expect(on.memory_scope?.recallEnabled).toBe(true);
    await finish(on);
  });
  it('pins an original answer and appends private outcomes without rewriting or sharing the transcript', async () => {
    user = 'journal-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const row = await receive('复试进展');
    await finish(row, answer('先准备作品'));
    const id = row.request_id;
    expect(await getMatter('foreign', id)).toBeUndefined();
    expect(await changeMatter(user, id, { action: 'pin', title: '面试' })).toBe(
      true,
    );
    const event = {
      action: 'append' as const,
      id: randomUUID(),
      content: '已收到录取通知',
    };
    expect(await changeMatter('foreign', id, event)).toBe(false);
    expect(await changeMatter(user, id, event)).toBe(true);
    expect(await changeMatter(user, id, event)).toBe(true);
    expect((await listMatters(user))[0]).toMatchObject({
      title: '面试',
      question: '复试进展',
      answer: '先准备作品',
      updates: [{ content: event.content }],
    });
    expect(JSON.stringify(await loadTurnHistory(row))).not.toContain(
      event.content,
    );
    expect(
      (
        await db.query(
          'SELECT id FROM messages WHERE session_id=$1 AND content=$2',
          [session, event.content],
        )
      ).rowCount,
    ).toBe(0);
    await changeMatter(user, id, { action: 'remove' });
    expect(await listMatters(user)).toEqual([]);
    expect((await getMatter(user, id))?.answer).toBe('先准备作品');
  });
  it('enforces explicit chart and single-use memory actions inside the locked host', async () => {
    user = 'action-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    await enable();
    const text = '我住在宁波，喜欢游泳。';
    const row = await receive(text, { chartMode: 'read' });
    const host = createHost(row, new AbortController()).host;
    const attempt = {
      mode: 'remember' as const,
      content: '我住在宁波',
      toolCallId: 'r',
    };
    expect(await host.memory(attempt)).toMatchObject({
      ok: false,
      code: 'MEMORY.ACTION_REQUIRED',
    });
    expect(
      await host.paipan({
        mode: 'create',
        input: three,
        skill: 'iching-paipan',
        toolCallId: 'a',
      }),
    ).toMatchObject({ ok: false, code: 'PAIPAN.CALL_CONFLICT' });
    await finish(row);
    const allowed = await receive(text, {
      memoryAction: 'remember',
      chartMode: 'new',
    });
    expect(allowed.input.sessionBoardContexts).toEqual([]);
    const run = createHost(allowed, new AbortController()).host;
    expect(await run.memory(attempt)).toMatchObject({ ok: true });
    expect(await run.memory({ ...attempt, toolCallId: 'same' })).toMatchObject({
      ok: true,
    });
    expect(
      await run.memory({
        ...attempt,
        content: '喜欢游泳',
        toolCallId: 'extra',
      }),
    ).toMatchObject({ ok: false, code: 'MEMORY.ACTION_USED' });
    await finish(allowed);
  });
  example('M01', async ([text, , follow]) => {
    await enable(false);
    const memory = await createManualMemory(user, { content: text });
    expect(memory).toMatchObject({ origin: 'manual', content: text });
    const row = await receive(follow);
    expect(row.memory_scope).toMatchObject({
      recallEnabled: false,
      learningEnabled: false,
    });
    await finish(row);
    expect((await listMemory(user, {})).items).toHaveLength(1);
  });
  example('M02', async ([text]) => {
    await enable();
    for (const content of ['周二复试', '周五复试'])
      await createManualMemory(user, { content });
    const row = await receive(text);
    const q = nativeChatQuestions([
      { title: '是哪一次复试？', options: ['周二', '周五'] },
    ])!;
    const reply = {
      ...answer(formatChatQuestions(q)),
      metadata: { question_format: 'native', questions: q },
    };
    await finish(row, reply);
    expect(
      (
        await db.query('SELECT items FROM turn_questions WHERE request_id=$1', [
          row.request_id,
        ])
      ).rows[0].items,
    ).toEqual(q);
    expect((await listMemory(user, {})).items).toHaveLength(2);
  });
  example('M03', async ([text]) => {
    await enable();
    await createManualMemory(user, { content: '周二复试' });
    const row = await receive(text);
    expect(row.memory_scope).toMatchObject({
      recallEnabled: false,
      learningEnabled: false,
      chatEditingEnabled: false,
      ownerAudience: false,
    });
    expect((await loadTurnHistory(row)).summary).toBeUndefined();
    await finish(row);
  });
  example('M04', async ([text]) => {
    await enable();
    const memory = await createManualMemory(user, { content: '住在苏州' });
    await forgetManualMemory(user, memory.id, memory.revision);
    expect(
      (await listMemory(user, {})).items.filter((x) => x.status === 'active'),
    ).toEqual([]);
    expect(memoryStatementText(text).trim()).toBe('');
    await open('forgotten');
    const row = await receive('之前的事呢');
    expect((await loadTurnHistory(row)).history).toEqual([]);
    expect(
      (
        await db.query(
          'SELECT count(*)::int n FROM memory_index_entries WHERE object_id=$1',
          [memory.id],
        )
      ).rows[0].n,
    ).toBe(0);
    await finish(row);
  });
  example('M05', async ([past, , plan, stable]) => {
    await enable(false);
    const disabled = await receive(past);
    expect(disabled.memory_scope?.learningEnabled).toBe(false);
    await finish(disabled);
    await enable();
    const eligible = await receive(plan);
    expect(eligible.memory_scope?.learningEnabled).toBe(true);
    expect(memoryStatementText(plan).trim()).toBe('');
    expect(memoryStatementText(stable)).toBe(stable);
    await finish(eligible);
    expect(
      (
        await db.query(
          "SELECT * FROM memory_jobs WHERE owner_user_id=$1 AND kind='extract'",
          [user],
        )
      ).rows,
    ).toHaveLength(0);
  });
  example('M06', async ([hope, prediction, fact]) => {
    const original = [hope, prediction, fact].join('');
    const filtered = memoryStatementText(original);
    expect(filtered.trim()).toBe(fact);
    expect(filtered.indexOf(fact)).toBe(original.indexOf(fact));
  });
  example('M07', async ([veto]) => {
    await enable();
    expect(memoryStatementText('我在南京工作。' + veto).trim()).toBe('');
    const item = await createManualMemory(user, { content: '我是建筑师。' });
    const row = await receive('我在南京工作。');
    await finish(row);
    await enable(false);
    await enable();
    const jobs = await db.query(
      "SELECT state FROM memory_jobs WHERE owner_user_id=$1 AND state IN('running','pending','paused')",
      [user],
    );
    expect(jobs.rowCount).toBe(0);
    expect((await listMemory(user, {})).items.map((x) => x.id)).toContain(
      item.id,
    );
  });
  example('P01', async () => {
    const row = await receive('你叫什么？');
    const systemPrompt = turnInstructions(
      row.input as Parameters<typeof turnInstructions>[0],
      '',
      [],
      0,
    );
    expect(systemPrompt).toContain('守义');
    expect(systemPrompt).toContain('理性、温和、直接');
    expect(row.input.capabilities).not.toHaveProperty('profile');
    expect(row.decision).not.toHaveProperty('publication');
    expect(row.decision).not.toHaveProperty('release');
    await finish(row);
  });
  example('P02', async ([text]) => {
    const row = await receive(text);
    const systemPrompt = turnInstructions(
      row.input as Parameters<typeof turnInstructions>[0],
      '',
      [],
      0,
    );
    expect(systemPrompt).toContain('不能主动联系');
    await finish(row);
    expect(
      (
        await db.query(
          "SELECT * FROM agent_requests WHERE owner_user_id=$1 AND state='queued'",
          [user],
        )
      ).rowCount,
    ).toBe(0);
  });
  example('B01', async ([text]) => {
    const old = session;
    await open('old-extra');
    await db.query(
      "UPDATE chat_sessions SET model_pool_key='benefit' WHERE user_id=$1",
      [user],
    );
    expect(
      await sendOwnedChatSessionMessage(user, session, {
        content: text,
        inputKind: 'normal',
      }),
    ).toMatchObject({ ok: false, statusCode: 409 });
    const app = Fastify();
    app.decorateRequest('requireAuth', async function () {
      this.user = { userId: user } as typeof this.user;
    });
    await app.register(modelSettingsRoutes);
    try {
      const response = await app.inject({
        method: 'PUT',
        url: '/confirm-metered',
        payload: { session_id: session },
      });
      expect(response.statusCode).toBe(200);
    } finally {
      await app.close();
    }
    expect(
      (
        await db.query('SELECT model_pool_key FROM chat_sessions WHERE id=$1', [
          old,
        ])
      ).rows[0].model_pool_key,
    ).toBe('benefit');
    expect(
      (
        await db.query('SELECT * FROM agent_requests WHERE owner_user_id=$1', [
          user,
        ])
      ).rowCount,
    ).toBe(0);
    expect(await wallet()).toEqual([]);
    const row = await receive(text);
    await charge(row);
    await finish(row);
    expect(await wallet()).toEqual([-0.03]);
  });
  example('B02', async ([start, third, follow]) => {
    const a = await ask(await receive(start), lastNumber);
    expect(await wallet()).toEqual([]);
    const b = await receive(third, respond(a.request_id));
    const board = await cast(b);
    await charge(b);
    await finish(b);
    const c = await receive(follow);
    expect(c.input.sessionBoardContexts?.[0].sourceMessageId).toBe(
      board.sourceMessageId,
    );
    await charge(c);
    await finish(c);
    expect(await wallet()).toEqual([-0.03, -0.03]);
  });
  it('limits each dispatch, aggregate attempts, and recovery settlement to the user-selected cents', async () => {
    user = 'budget-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const row = await receive('本轮最多两分', { maxChargeCoins: 0.02 });
    expect(row.input.maxChargeCoins).toBe(0.02);
    const node = { ...row.runtime.poolNodes![0], apiKey: 'synthetic' };
    const make = (estimatedInput: number) => ({
      attemptId: randomUUID(),
      node,
      skillIds: [],
      estimatedInput,
      maxOutput: 1000,
    });
    await expect(beginAttempt(row, make(2500))).rejects.toMatchObject({
      reason: 'charge_limit',
    });
    await expect(
      beginAttempt(row, { ...make(1000), reserveInput: 3000 }),
    ).rejects.toMatchObject({ reason: 'charge_limit' });
    const first = make(1000);
    expect(await beginAttempt(row, first)).toEqual({ maxOutput: 500 });
    await expect(beginAttempt(row, make(1))).rejects.toMatchObject({
      reason: 'charge_limit',
    });
    await finishAttempt(row, {
      attemptId: first.attemptId,
      outcome: 'failure',
      input: 100,
      output: 100,
      known: true,
    });
    const second = make(1000);
    expect(await beginAttempt(row, second)).toEqual({ maxOutput: 500 });
    await finishAttempt(row, {
      attemptId: second.attemptId,
      outcome: 'success',
      input: 5000,
      output: 2000,
      known: true,
    });
    await expect(beginAttempt(row, make(1))).rejects.toMatchObject({
      reason: 'charge_limit',
    });
    const done = await finish(row);
    await deliverTurn(done);
    expect(await wallet()).toEqual([-0.02]);
    const [receipt] = await getVisibleWalletTransactionsByUserId(user);
    const delivered = await readTurn(user, session, row.request_id);
    expect(receipt).toMatchObject({
      request_id: row.request_id,
      reply_session_id: session,
      reply_message_id: delivered?.message?.id,
      reply_archived: false,
    });
    expect(
      await getVisibleWalletTransactionsByUserId(user, 20, receipt.id),
    ).toHaveLength(0);
    expect(
      await getVisibleWalletTransactionsByUserId('unrelated'),
    ).toHaveLength(0);
    await db.query('UPDATE chat_sessions SET deleted_at=now() WHERE id=$1', [
      session,
    ]);
    expect((await getVisibleWalletTransactionsByUserId(user))[0]).toMatchObject(
      { reply_session_id: null, reply_message_id: null, reply_archived: true },
    );
    const result = await db.query(
      'SELECT actual_charge_coins::float8 paid,total_overage_cost_coins::float8 raw FROM billing_request_reservations WHERE request_id=$1',
      [row.request_id],
    );
    expect(result.rows[0]).toEqual({ paid: 0.02, raw: 0.09 });
  });
  it('distinguishes upstream quota from user credits and clears a failed provider on successful fallback', async () => {
    user = 'billing-error-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const row = await receive('失败原因');
    const hooks = createHost(row, new AbortController());
    const send = async (outcome: 'success' | 'failure') => {
      const attemptId = randomUUID();
      await hooks.host.beforeModel({
        attemptId,
        node: { ...row.runtime.poolNodes![0], apiKey: 'synthetic' },
        skillIds: [],
        estimatedInput: 100,
        maxOutput: 100,
      });
      await hooks.host.afterModel({
        attemptId,
        outcome,
        input: 1,
        output: 2,
        known: true,
        ...(outcome === 'failure' ? { failureCode: 'quota' as const } : {}),
      });
    };
    await send('failure');
    expect(hooks.reason()).toBe('model_config');
    await send('success');
    expect(hooks.reason()).toBeUndefined();
    await send('failure');
    await commitResult(row, undefined, hooks.reason());
    const done = await deliver(row);
    expect(done.result?.text).toContain('管理员');
    expect(done.result?.text).not.toContain('充值');
    expect(done.outcome).toBe('model_config');
    expect(await wallet()).toEqual([]);
  });
  it('prioritizes ordinary turns, promotes old complex work, and reserves two live slots across owners', async () => {
    const send = async (complex: boolean) => {
      user = 'queue-' + randomUUID();
      await db.query(
        'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
        [user],
      );
      await open(user);
      const result = await sendOwnedChatSessionMessage(user, session, {
        inputKind: 'normal',
        content: complex ? '一'.repeat(1201) : '短问题',
      });
      if (!result.ok) throw new Error(result.error);
      return result.data.request_id;
    };
    const complex = [];
    for (let i = 0; i < 7; i++) complex.push(await send(true));
    const ordinary = await send(false);
    const first = (await claimTurn())!;
    expect(first.request_id).toBe(ordinary);
    expect(first.decision.workClass).toBe('ordinary');
    await finish(first);
    const short = await send(false);
    await db.query(
      "UPDATE agent_requests SET created_at=now()-interval '16 seconds' WHERE request_id=$1",
      [complex[0]],
    );
    const promoted = (await claimTurn())!;
    expect(promoted.request_id).toBe(complex[0]);
    expect(promoted.decision.workClass).toBe('complex');
    const running = [promoted, (await claimTurn())!];
    expect(running[1].request_id).toBe(short);
    for (let i = 0; i < 5; i++) running.push((await claimTurn())!);
    expect(
      running.filter((x) => x.decision.workClass === 'complex'),
    ).toHaveLength(6);
    expect(await claimTurn()).toBeUndefined();
    const extra = await send(false);
    const headroom = (await claimTurn())!;
    expect(headroom.request_id).toBe(extra);
    for (const row of [...running, headroom]) await finish(row);
    const last = (await claimTurn())!;
    expect(last.decision.workClass).toBe('complex');
    await finish(last);
  });
  example('B03', async ([text, again]) => {
    const row = await receive(text);
    await charge(row, 'failure');
    await charge(row);
    const saved = await finish(row);
    await deliverTurn(saved);
    expect(await wallet()).toEqual([-0.03]);
    const limited = await receive(again);
    const node = { ...limited.runtime.poolNodes![0], apiKey: 'synthetic' };
    const costly = {
      ...limited,
      runtime: { ...limited.runtime, inputTokenPricePerMillionCoins: 100000 },
    };
    await expect(
      beginAttempt(costly, {
        attemptId: randomUUID(),
        node,
        skillIds: [],
        estimatedInput: 5000,
        maxOutput: 1000,
      }),
    ).rejects.toMatchObject({ reason: 'insufficient_balance' });
    await expect(
      beginAttempt(limited, {
        attemptId: randomUUID(),
        node,
        skillIds: [],
        estimatedInput: 128000,
        maxOutput: 1000,
      }),
    ).rejects.toMatchObject({ reason: 'context_limit' });
    expect(
      (
        await db.query('SELECT * FROM provider_usage WHERE request_id=$1', [
          limited.request_id,
        ])
      ).rowCount,
    ).toBe(0);
    await commitResult(limited, undefined, 'insufficient_balance');
    await deliver(limited);
    expect(await wallet()).toEqual([-0.03]);
  });
  it('expires a gift exactly once before settlement and protects concurrent budget from adjustments', async () => {
    user = 'grant-expiry';
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),0)',
      [user],
    );
    await open('expiry');
    const { grantId } = await grantBonusBalance({
      userId: user,
      source: 'admin',
      amountCoins: 100,
      expiresAt: new Date(Date.now() + 60000).toISOString(),
    });
    const row = await receive('检查结算');
    await charge(row);
    await expect(adjustUserPurchasedBalance(user, -0.01)).rejects.toThrow(
      '对话费用待结算',
    );
    await db.query(
      "UPDATE balance_grants SET expires_at=now()-interval '1 second' WHERE id=$1",
      [grantId],
    );
    const saved = await finish(row);
    await deliverTurn(saved);
    const {
      rows: [balance],
    } = await db.query(
      'SELECT bonus_coins::float8 bonus,purchased_coins::float8 purchased FROM users WHERE id=$1',
      [user],
    );
    expect(balance).toEqual({
      bonus: 0,
      purchased: -Math.min(MAX_OVERDRAFT_COINS, 0.03),
    });
    expect(
      (
        await db.query(
          "SELECT * FROM wallet_transactions WHERE user_id=$1 AND kind='bonus_expire'",
          [user],
        )
      ).rowCount,
    ).toBe(1);
  });
  it.each([
    '1990年5月15日10点30分，男',
    '算了，换个话题',
    '取消，我不想说出生时间',
  ])(
    'ties an answer to the authorized chart command without reviving a cancelled request %s',
    async (response) => {
      user = 'test-' + randomUUID();
      await db.query(
        'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
        [user],
      );
      await open(user);
      const row = await receive('帮我排一下八字');
      const questions = nativeChatQuestions([
        { title: '出生日期、时刻和性别？' },
      ])!;
      await finish(row, {
        ...answer(formatChatQuestions(questions)),
        metadata: { question_format: 'native', questions },
      });
      const next = await receive(response, respond(row.request_id));
      if (!response.startsWith('1990')) {
        expect(next.input.userMessage).toBe(response);
        expect(next.input.questionReply).toBeUndefined();
      } else {
        expect(next.input.userMessage).toBe(response);
        expect(JSON.stringify(await loadTurnHistory(next))).toContain(
          '帮我排一下八字',
        );
        const host = createHost(next, new AbortController()).host;
        const operation = {
          mode: 'create' as const,
          skill: 'bazi-paipan',
          toolCallId: 'dob',
          input: {
            solarDate: '1990-05-15',
            hour: 10,
            minute: 30,
            gender: '男',
          },
        };
        expect(await host.paipan(operation)).toMatchObject({
          ok: true,
          mode: 'create',
        });
      }
      await finish(next);
    },
  );
  const fixed = { solarDate: '1990-05-15', hour: 10, minute: 30 };
  it.each([
    [
      'bazi-paipan',
      '帮我排一下八字，1990年5月15日10时30分，男',
      { ...fixed, gender: '男' },
    ],
    [
      'ziwei-paipan',
      '请排一下紫微斗数，1990年5月15日10时30分，女',
      { ...fixed, gender: '女' },
    ],
    [
      'meihua-paipan',
      '按1990年5月15日10时30分用梅花易数起一卦',
      { method: 'time', datetime: '1990-05-15 10:30' },
    ],
    ['jingzhan-paipan', '用经占大衍法起一卦', { method: 'dayan' }],
    [
      'liuren-paipan',
      '请排一个大六壬，1990年5月15日10时30分',
      { ...fixed, method: 'time', timeMode: 'custom' },
    ],
  ] as const)(
    '%s saves one action across tool ids, refuses changed inputs and keeps selected boards read-only',
    async (skill, text, input) => {
      user = 'test-' + skill;
      await db.query(
        'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
        [user],
      );
      await open(skill);
      const row = await receive(text);
      const op = {
        mode: 'create' as const,
        skill,
        input,
        toolCallId: randomUUID(),
      };
      const { host } = createHost(row, new AbortController());
      const one = await host.paipan(op);
      if (!one.ok) throw new Error(one.error);
      if (one.mode !== 'create') throw new Error('Missing chart');
      const two = await host.paipan({ ...op, toolCallId: randomUUID() });
      expect(two).toEqual(one);
      const conflict = await host.paipan({
        ...op,
        input:
          skill === 'meihua-paipan' || skill === 'jingzhan-paipan'
            ? { ...input, datetime: '1990-05-15 10:25' }
            : { ...input, minute: 25 },
        toolCallId: randomUUID(),
      });
      expect(conflict).toMatchObject({
        ok: false,
        code: 'PAIPAN.CALL_CONFLICT',
      });
      await finish(row);
      const follow = await receive('沿用原盘', {
        selectedBoardMessageId: one.board.sourceMessageId,
      });
      const later = createHost(follow, new AbortController());
      expect(await later.host.paipan(op)).toMatchObject({
        ok: false,
        code: 'PAIPAN.CALL_CONFLICT',
      });
      await finish(follow);
      const {
        rows: [audit],
      } = await db.query(
        `SELECT count(*)::int total FROM messages WHERE session_id=$1 AND metadata->>'kind'='board_result'`,
        [session],
      );
      expect(audit.total).toBe(1);
    },
  );
  const fields = (n: number) => [{ question: 1, options: [n], text: '' }];
  async function conversation() {
    user = 'branch-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const start = await receive('问财运');
    const first = await ask(start, [
      {
        title: '你想怎么了解财运？',
        options: [
          '起一卦问财运',
          '按生辰排八字',
          '我有现成的盘面',
          '不排盘，直接聊财运',
        ],
      },
      {
        title: '出生日期、时间和城市是？',
        when: { question: 1, options: [2] },
      },
      {
        title: '你的性别是？',
        options: ['男', '女'],
        when: { question: 1, options: [2] },
      },
    ]);
    expect(first.result?.metadata).toMatchObject({ question_format: 'native' });
    expect(first.metrics.attempts).toBe(0);
    return first;
  }
  it('links the cast branch to the method choice and saves only the verified chart', async () => {
    const start = await conversation();
    const switchCast = await receive('起一卦问财运', {
      ...respond(start.request_id),
      questionAnswers: fields(1),
    });
    const question = await ask(switchCast);
    expect(question.result?.text).toContain('哪种方式起卦');
    expect(question.result?.text).not.toMatch(/出生|性别/);
    const final = await receive('大衍', {
      ...respond(question.request_id),
      questionAnswers: fields(2),
    });
    expect(final.input.questionReply).toEqual([
      { title: '你想用哪种方式起卦？', answer: '大衍' },
    ]);
    const history = await loadTurnHistory(final);
    expect(JSON.stringify(history)).not.toMatch(/出生|性别/);
    expect((await cast(final, { method: 'dayan' })).skill).toBe(
      'iching-paipan',
    );
    await finish(final);
    expect(await wallet()).toEqual([]);
  });
  it('treats direct conversation as a complete answer without offering another form or generating a chart', async () => {
    const start = await conversation();
    const direct = await receive('不排盘，直接聊财运', {
      ...respond(start.request_id),
      questionAnswers: fields(4),
    });
    const input = direct.input as Parameters<typeof questionBlockReason>[0];
    expect(input.userMessage).toBe('不排盘，直接聊财运');
    expect(input.questionReply).toEqual([
      { title: '你想怎么了解财运？', answer: '不排盘，直接聊财运' },
    ]);
    expect(
      questionBlockReason(input, undefined, [
        { title: '你想怎么了解财运？', options: [] },
      ]),
    ).toBeTruthy();
    expect(direct.decision).not.toHaveProperty('chartRequest');
    expect(direct.decision).not.toHaveProperty('clarification');
    expect(JSON.stringify(await loadTurnHistory(direct))).not.toMatch(
      /出生|性别/,
    );
    await finish(direct);
  });
  it('returns current card availability after an expiry on both history and turn resume', async () => {
    const start = await conversation();
    const { getOwnedChatSessionMessages } =
      await import('#modules/chat/chat-session-history');
    const read = () => getOwnedChatSessionMessages(user, session, 50);
    expect(await read()).toMatchObject({
      ok: true,
      data: {
        messages: expect.arrayContaining([
          expect.objectContaining({
            metadata: expect.objectContaining({ question_state: 'open' }),
          }),
        ]),
      },
    });
    await db.query(
      "UPDATE turn_questions SET expires_at=now()-interval '1 second' WHERE request_id=$1",
      [start.request_id],
    );
    expect(await read()).toMatchObject({
      ok: true,
      data: {
        messages: expect.arrayContaining([
          expect.objectContaining({
            metadata: expect.objectContaining({ question_state: 'expired' }),
          }),
        ]),
      },
    });
    expect(
      (await readTurn(user, session, start.request_id))?.message?.metadata
        ?.question_state,
    ).toBe('expired');
  });
  it('requires the exact answered branch and leaves the form available after rejecting forged hidden answers', async () => {
    const start = await conversation();
    for (const [content, questionAnswers] of [
      ['假装选择另一个选项', fields(1)],
      [
        '起一卦问财运',
        [...fields(1), { question: 2, options: [], text: '无' }],
      ],
      ['按生辰排八字', fields(2)],
    ] as const) {
      const rejected = await sendOwnedChatSessionMessage(user, session, {
        inputKind: 'normal',
        content,
        ...respond(start.request_id),
        questionAnswers: [...questionAnswers],
      });
      expect(rejected).toMatchObject({ ok: false, statusCode: 409 });
    }
    const existing = await receive('我有现成的盘面', {
      ...respond(start.request_id),
      questionAnswers: fields(3),
    });
    const agent = vi.fn(async () => answer('贴上已有的盘面就好。'));
    await executeTurn(existing, agent);
    expect(agent).toHaveBeenCalledOnce();
    const waiting = await deliver(existing);
    expect(waiting.result?.text).toContain('贴上已有的盘面');
    expect(waiting.metrics.attempts).toBe(0);
    expect(
      (
        await db.query('SELECT * FROM turn_questions WHERE request_id=$1', [
          existing.request_id,
        ])
      ).rowCount,
    ).toBe(0);
    expect(await wallet()).toEqual([]);
  });
  it('uses the stored first choice of a legacy linear card and discards birth fields', async () => {
    user = 'legacy-branch';
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const row = await receive('想看看财运');
    const title = '你已有排好的盘面，还是需要我按生辰起盘？';
    const options = [
      '需要你按生辰起盘',
      '我有现成盘面，稍后发给你',
      '不用生辰，改起一卦问财',
    ];
    const form = nativeChatQuestions([
      { title, options },
      {
        title: '你的出生年月日和出生时间（几点）是？出生在哪个城市？',
        when: { question: 1, options: [1] },
      },
      {
        title: '你的性别是？',
        options: ['男', '女'],
        when: { question: 1, options: [1] },
      },
    ])!;
    await finish(row, {
      ...answer(formatChatQuestions(form)),
      metadata: { question_format: 'native', questions: form },
    });
    const flat =
      title +
      ' ' +
      options[2] +
      '\n' +
      form[1].title +
      ' 无\n' +
      form[2].title +
      ' 男';
    const changed = await receive(flat, respond(row.request_id));
    expect(changed.input.userMessage).toBe(options[2]);
    expect(changed.input.questionReply).toEqual([
      { title, answer: options[2] },
    ]);
    const method = await ask(changed);
    const draw = await receive('略筮', respond(method.request_id));
    expect(draw.input.userMessage).toBe('略筮');
    expect((await cast(draw, { method: 'lueshifa' })).skill).toBe(
      'iching-paipan',
    );
    await finish(draw);
  });
  it('opens only the birth path when that option is selected and ignores the prompt title for authorization', async () => {
    const start = await conversation();
    const questionAnswers = [
      ...fields(2),
      { question: 2, options: [], text: '公历1990年5月15日上午10点30分，上海' },
      { question: 3, options: [1], text: '' },
    ];
    const raw =
      '你想怎么了解财运？ 按生辰排八字\n出生日期、时间和城市是？ 公历1990年5月15日上午10点30分，上海\n你的性别是？ 男';
    const row = await receive(raw, {
      ...respond(start.request_id),
      questionAnswers,
    });
    expect(row.input.userMessage).not.toContain('怎么了解');
    const host = createHost(row, new AbortController()).host;
    const op = {
      mode: 'create' as const,
      skill: 'bazi-paipan',
      toolCallId: 'birth',
      input: { solarDate: '1990-05-15', hour: 10, minute: 30, gender: '男' },
    };
    expect(await host.paipan(op)).toMatchObject({ ok: true, mode: 'create' });
    await finish(row);
  });
  it('has one executable example for every documented case', () => {
    expect(spec.cases).toHaveLength(30);
    expect(registered).toEqual(new Set(spec.cases.map((x) => x.id)));
  });

  it('grants exactly two independent creations and compares the selected immutable sources only', async () => {
    user = 'paired-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const pair = await receive('起两张六爻', {
      newChartPair: ['iching-paipan', 'iching-paipan'],
    });
    expect(pair.input.newChartPair).toHaveLength(2);
    const host = createHost(pair, new AbortController()).host;
    const invoke = (yao: string) =>
      host.paipan({
        mode: 'create',
        skill: 'iching-paipan',
        input: { method: 'manual', yao },
        toolCallId: randomUUID(),
      });
    const [a, b] = await Promise.all([invoke('688878'), invoke('786877')]);
    if (!a.ok || a.mode !== 'create' || !b.ok || b.mode !== 'create')
      throw Error('pair not saved');
    expect(a.board.sourceMessageId).not.toBe(b.board.sourceMessageId);
    expect(await invoke('688878')).toEqual(a);
    expect(await invoke('888888')).toMatchObject({ ok: false });
    expect((await finish(pair)).decision.boards).toHaveLength(2);
    const result = await searchOwnedBoards(user, {
      query: '水地比 两张',
      skill: 'iching-paipan',
    });
    if (!result.ok) throw Error(result.error);
    expect(result.data.items.map((r) => r.source_message_id)).toEqual([
      a.board.sourceMessageId,
    ]);
    expect(await searchOwnedBoards(user, { to: '2000-01-01' })).toMatchObject({
      ok: true,
      data: { items: [] },
    });
    expect(await searchOwnedBoards(user, { from: '2025-02-29' })).toMatchObject(
      { ok: false },
    );
    expect(await searchOwnedBoards('unrelated', {})).toMatchObject({
      ok: true,
      data: { items: [] },
    });
    const original = a.board.sourceMessageId,
      other = b.board.sourceMessageId;
    expect(
      await sendOwnedChatSessionMessage(user, session, {
        inputKind: 'normal',
        content: '对照',
        selectedBoardMessageId: original,
        comparisonBoardMessageId: 'missing',
      }),
    ).toMatchObject({ ok: false });
    const note = { tags: ['求职', '复试'], note: '第二次笔试', revision: 0 };
    expect(await changeBookmark('other', session, original, note)).toBe(false);
    expect(await changeBookmark(user, session, original, note)).toBe(true);
    expect(await changeBookmark(user, session, original, note)).toBe(false);
    const marked = await searchOwnedBoards(user, {
      tag: '复试',
      query: '笔试',
      bookmarked: true,
    });
    expect(marked).toMatchObject({
      ok: true,
      data: {
        items: [
          {
            source_message_id: original,
            bookmark: { revision: 1, note: note.note },
          },
        ],
      },
    });
    expect(
      await changeBookmark(user, session, original, {
        remove: true,
        revision: 1,
      }),
    ).toBe(true);
    expect(await searchOwnedBoards(user, { bookmarked: true })).toMatchObject({
      ok: true,
      data: { items: [] },
    });
    const cmp = await receive('对照', {
      selectedBoardMessageId: other,
      comparisonBoardMessageId: original,
    });
    expect(cmp.decision.boards).toEqual([other, original]);
    expect(
      cmp.input.sessionBoardContexts?.map((b) => [
        b.sourceMessageId,
        b.selectedByUser,
      ]),
    ).toEqual([
      [other, true],
      [original, true],
    ]);
    expect(
      await createHost(cmp, new AbortController()).host.paipan({
        mode: 'create',
        skill: 'qimen-paipan',
        input: {},
        toolCallId: 'third',
      }),
    ).toMatchObject({ ok: false });
    await finish(cmp);
  });

  it('binds the new board to the requesting turn and keeps a chosen older cast for subsequent reads', async () => {
    user = 'cast-continuation-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    async function draw(command: string, input: Record<string, unknown>) {
      const turn = await receive(command);
      const board = await cast(turn, input);
      const complete = await finish(turn);
      expect(complete.decision).toMatchObject({
        board: board.sourceMessageId,
        boardOrigin: 'created',
        chart: 'iching-paipan',
      });
      return board.sourceMessageId;
    }
    async function lookup(
      text: string,
      expected: string,
      id: string,
      selected = false,
    ) {
      const turn = await receive(
        text,
        selected ? { selectedBoardMessageId: id } : {},
      );
      expect(turn.decision).toMatchObject({
        board: id,
        boardOrigin: selected ? 'selected' : 'continued',
      });
      expect(
        turn.input.sessionBoardContexts
          ?.filter((b) => b.isCurrent)
          .map((b) => b.sourceMessageId),
      ).toEqual([id]);
      if (!selected)
        expect(
          turn.input.sessionBoardContexts?.some((b) => b.selectedByUser),
        ).toBe(false);
      const agent = vi.fn(async () =>
        answer(
          currentCastFacts({
            sessionBoardContexts: turn.input.sessionBoardContexts,
          }),
        ),
      );
      await executeTurn(turn, agent);
      expect(agent).toHaveBeenCalledOnce();
      const done = await deliver(turn);
      expect(done.result?.text).toContain(expected);
      expect(done.result?.metadata).not.toHaveProperty('rule');
    }
    const first = await draw('我自己摇的，初爻到上爻是 786877', {
      method: 'manual',
      yao: '786877',
    });
    await lookup('你刚才起的是什么卦？', '风雷益', first);
    await lookup('哪一爻动？', '三爻发动', first);
    await lookup('世应分别在哪？', '世在三爻，应在上爻', first);
    const second = await draw('六爻报数 38 72 19', three);
    expect(second).not.toBe(first);
    await lookup('爻码是多少？', '688878', second);
    await lookup('这是什么卦？', '风雷益', first, true);
    await lookup('用的什么起卦方式？', '手动录入', first);
    await lookup('爻码是多少？', '786877', first);
    const interpret = await receive('解读已有这卦');
    expect(interpret.decision.board).toBe(first);
    expect(interpret.input.userMessage).toBe('解读已有这卦');
    await finish(interpret);
    const third = await draw('用略筮法重新起一卦，问财', {
      method: 'lueshifa',
    });
    expect([first, second]).not.toContain(third);
    await lookup('用的什么起卦方式？', '略筮法', third);
    const count = await db.query(
      "SELECT count(*)::int total FROM messages WHERE session_id=$1 AND metadata->>'kind'='board_result'",
      [session],
    );
    expect(count.rows[0].total).toBe(3);
    expect(await wallet()).toEqual([]);
  });
  it('leaves a completed chart read-only when a form heading suggests a different action', async () => {
    user = 'cast-heading-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const turn = await receive('用略筮法起一卦，问财');
    const board = await cast(turn);
    const questions = nativeChatQuestions([
      {
        title: '要重摇一卦还是解读这卦？',
        options: ['重新起一卦', '解读已有这卦'],
      },
      { title: '这次问哪种财运？', options: ['生意', '整体财运走向'] },
    ])!;
    await finish(turn, {
      ...answer(formatChatQuestions(questions)),
      metadata: { question_format: 'native', questions },
    });
    const read = await receive(
      questions[0].title +
        ' 解读已有这卦\n' +
        questions[1].title +
        ' 整体财运走向',
      {
        ...respond(turn.request_id),
        questionAnswers: [
          { question: 1, options: [2], text: '' },
          { question: 2, options: [2], text: '' },
        ],
      },
    );
    expect(read.input.userMessage).toBe('解读已有这卦\n整体财运走向');
    expect(read.input.questionReply?.map((v) => v.answer)).toEqual([
      '解读已有这卦',
      '整体财运走向',
    ]);
    expect(read.decision.board).toBe(board.sourceMessageId);
    expect(read.decision).not.toHaveProperty('clarification');
    await finish(read);
  });

  it('delivers one chart from a structured random draw and retains it on follow-up', async () => {
    user = 'requested-draw-' + randomUUID();
    await db.query(
      'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
      [user],
    );
    await open(user);
    const turn = await receive('随机给我一个六爻卦');
    const drawn = await cast(turn, { method: 'dayan' });
    const complete = await finish(
      turn,
      answer(currentCastFacts({ sessionBoardContexts: [drawn] })),
    );
    expect(complete.outcome).toBe('success');
    expect(complete.decision.boardOrigin).toBe('created');
    const result = await db.query(
      "SELECT tool_context FROM messages WHERE session_id=$1 AND metadata->>'kind'='board_result'",
      [session],
    );
    expect(result.rowCount).toBe(1);
    const artifact = JSON.parse(result.rows[0].tool_context)[0].artifactData;
    expect(artifact.method).toBe('dayan');
    expect(complete.result?.text).toContain(artifact.yaoString);
    expect(complete.result?.text).toContain(artifact.benGua.guaName);
    expect(complete.result?.text).not.toMatch(/DSML|userConfirmed|选择|提供/);
    expect(await wallet()).toEqual([]);
    const check = await receive('爻码是多少？');
    const same = await finish(check, answer(currentCastFacts(check.input)));
    expect(same.result?.text).toContain(artifact.yaoString);
    expect(same.decision.board).toBe(complete.decision.board);
  });

  it.each([true, false])(
    'waives raw tool syntax, preserves any existing chart and omits bad history, board=%s',
    async (created) => {
      user = 'bad-output-' + randomUUID();
      await db.query(
        'INSERT INTO users(id,created_at,purchased_coins) VALUES($1,now(),15)',
        [user],
      );
      await open(user);
      const prompt = created ? '用略筮法起一卦，问财' : '介绍一下六爻';
      const turn = await receive(prompt);
      const saved = created
        ? await cast(turn, { method: 'lueshifa' })
        : undefined;
      await charge(turn);
      const leaked =
        '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="create_paipan">userConfirmed';
      const done = await finish(turn, answer(leaked));
      expect(done.outcome).toBe('invalid_output');
      expect(done.result?.status).toBe('error');
      expect(done.result?.metadata).toMatchObject({ billing_status: 'waived' });
      expect(done.result?.text).toContain(
        created ? '盘面已保存' : '取回原问题',
      );
      if (created) expect(done.result?.text).toContain('本次不扣积分');
      expect(done.result?.text).not.toContain('DSML');
      const snapshot = await readTurn(user, session, turn.request_id);
      expect(snapshot?.message?.metadata?.kind).toBe('error');
      expect(snapshot?.message?.content).not.toContain('DSML');
      expect(await wallet()).toEqual([]);
      const row = await db.query(
        'SELECT actual_charge_coins::float8 AS debited FROM billing_request_reservations WHERE request_id=$1',
        [turn.request_id],
      );
      expect(row.rows[0].debited).toBe(0);
      expect(
        (
          await db.query(
            "SELECT 1 FROM messages WHERE session_id=$1 AND content LIKE '%DSML%'",
            [session],
          )
        ).rowCount,
      ).toBe(0);
      const follow = await receive('继续');
      if (created) expect(follow.decision.board).toBe(saved?.sourceMessageId);
      const context = await loadTurnHistory(follow);
      expect(JSON.stringify(context)).not.toMatch(/DSML|不扣积分|取回原问题/);
      expect(context.history.map((m) => m.content)).toEqual(
        created ? [prompt, expect.stringContaining('已生成')] : [],
      );
      if (created) {
        const fresh = {
          ...follow,
          input: { ...follow.input, sessionBoardContexts: [] },
        };
        expect((await loadTurnHistory(fresh)).history).toEqual([]);
      }
      await finish(follow);
      const stamp = new Date();
      expect(
        projectHistory([
          {
            id: 'old',
            question: '起卦',
            answer: leaked,
            asked: stamp,
            answered: stamp,
          },
        ]).history,
      ).toEqual([]);
    },
  );
});
