import { isolatedDatabase } from '../../isolated-db.js';
import { seedMemoryUsers, memoryStatement } from './fixture.js';
import { beforeEach, expect, it } from 'vitest';
import { getDbPool } from '#infrastructure/db-pool';
import { resetUserMessages } from '#infrastructure/repositories/chat-repository';
import type { LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';
import {
  DEFAULT_MEMORY_RUNTIME_POLICY,
  type MemoryHydration,
  type MemoryReference,
  type MemoryRequestScope,
} from '@fateclaw/contracts/memory';
import {
  createManualMemory,
  clearMemory,
  executeMemoryOperation,
  forgetManualMemory,
  getMemoryEvidence,
  listMemory,
  ownerMemorySnapshot,
  updateManualMemory,
  updateMemorySettings,
  memoryStatus,
} from '#modules/memory/service';
import { getMemoryRuntimePolicy } from '#modules/memory/policy';
import { claimMemoryJobs, processMemoryJob } from '#modules/memory/jobs';
import type { MemoryTextRunner } from '#modules/memory/model-client';
import {
  getCurrentMemorySource,
  insertMemoryItem,
  withMemoryReadTransaction,
  withMemoryTransaction,
} from '#modules/memory/repository';
import {
  authorizeMemoryRecall,
  prepareMemory,
  readMemory,
  searchMemory,
} from '#modules/memory/retrieval';
import {
  reserveMemoryBudget,
  settleMemoryBudget,
} from '#modules/memory/budget';

const runtime: LlmRuntimeSnapshot = {
  modelConfigId: 'synthetic',
  piApi: 'openai-completions',
  model: 'synthetic',
  apiKey: 'synthetic-test-value',
  authMode: 'openai_api_key',
  providerKey: 'synthetic',
};
isolatedDatabase('owner memory PostgreSQL integration', () => {
  beforeEach(seedMemoryUsers);
  it('prevents cross-owner memory evidence, item corrections and extraction jobs at the database boundary', async () => {
    const first = await createManualMemory('owner', {
      content: '我喜欢先看结论。',
    });
    const second = await createManualMemory('other', {
      content: '我喜欢详细说明。',
    });
    const db = getDbPool();
    const {
      rows: [proof],
    } = await db.query(
      'SELECT source_id FROM memory_evidence WHERE item_id=$1',
      [second.id],
    );
    await expect(
      db.query('UPDATE memory_evidence SET source_id=$2 WHERE item_id=$1', [
        first.id,
        proof.source_id,
      ]),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      db.query('UPDATE memory_items SET supersedes_id=$2 WHERE id=$1', [
        first.id,
        second.id,
      ]),
    ).rejects.toMatchObject({ code: '23503' });
    await expect(
      db.query(
        `INSERT INTO memory_jobs(owner_user_id,subject_id,source_id,kind,job_key,event_type,epoch)
      VALUES('owner','self:owner',$1,'extract','foreign-source','user_message_committed',1)`,
        [proof.source_id],
      ),
    ).rejects.toMatchObject({ code: '23503' });
    const { evidence } = await getMemoryEvidence('owner', first.id);
    expect(evidence.map((item) => item.quote)).toEqual(['我喜欢先看结论。']);
  });

  async function recall(
    scope: MemoryRequestScope,
    run: (
      context: NonNullable<Awaited<ReturnType<typeof authorizeMemoryRecall>>>,
    ) => Promise<MemoryHydration>,
  ): Promise<MemoryHydration> {
    const policy = await getMemoryRuntimePolicy();
    return withMemoryReadTransaction(async (db) => {
      const context = await authorizeMemoryRecall(db, scope, policy);
      if (!context) throw new Error('Synthetic recall is disabled');
      return run(context);
    });
  }
  const read = (scope: MemoryRequestScope, references: MemoryReference[]) =>
    recall(scope, (context) => readMemory(context, references));
  const search = (
    scope: MemoryRequestScope,
    query: string,
    sessionId = 'session-search',
  ) => recall(scope, (context) => searchMemory(context, { query }, sessionId));
  const prepare = (
    scope: MemoryRequestScope,
    sessionId: string,
    references: MemoryReference[] = [],
    query?: string,
  ) =>
    recall(scope, (context) =>
      prepareMemory(context, { query, references, sessionId }),
    );
  const refs = (hydration: MemoryHydration) =>
    hydration.excerpts.map((excerpt) => excerpt.reference);

  async function turn(
    sessionId: string,
    content: string,
    metadata?: Record<string, unknown>,
  ) {
    return memoryStatement(content, sessionId, undefined, metadata, {
      active: metadata?.active === true,
    });
  }
  it('M01/M05 requires opt-in for a new user', async () => {
    await getDbPool().query(
      "INSERT INTO users(id,created_at) VALUES('new-user',now())",
    );
    expect(await ownerMemorySnapshot('new-user')).toMatchObject({
      learningEnabled: false,
      recallEnabled: false,
      chatEditingEnabled: false,
    });
    await updateMemorySettings('new-user', {
      revision: 1,
      learning_enabled: true,
    });
    expect(await ownerMemorySnapshot('new-user')).toMatchObject({
      learningEnabled: true,
      recallEnabled: true,
    });
    await updateMemorySettings('new-user', {
      revision: 2,
      learning_enabled: false,
    });
    expect(await ownerMemorySnapshot('new-user')).toMatchObject({
      learningEnabled: false,
      recallEnabled: false,
      chatEditingEnabled: false,
    });
  });

  it('keeps temporary history without creating a learnable source or granting persona tools', async () => {
    await getDbPool().query(
      "INSERT INTO chat_sessions(id,temporary,user_id) VALUES('session-temp-example',true,'owner')",
    );
    const a = await turn('session-temp-example', '我在准备考试。');
    expect(a.scope).toMatchObject({
      learningEnabled: false,
      recallEnabled: false,
      chatEditingEnabled: false,
      profileEnabled: false,
    });
    expect(
      (await getDbPool().query('SELECT id FROM memory_sources')).rowCount,
    ).toBe(0);
    expect(
      (await getDbPool().query('SELECT id FROM memory_jobs')).rowCount,
    ).toBe(0);
    expect(
      (await getDbPool().query("SELECT id FROM messages WHERE role='user'"))
        .rowCount,
    ).toBe(1);
  });

  it('pauses the whole service without changing a personal preference or queuing deferred work', async () => {
    await getDbPool().query(`UPDATE memory_control SET enabled=false`);
    const paused = await turn('session-a', '我喜欢喝咖啡。');
    expect(paused.scope).toMatchObject({
      learningEnabled: false,
      recallEnabled: false,
      chatEditingEnabled: false,
    });
    expect((await listMemory('owner')).settings.learning_enabled).toBe(true);
    expect(
      (await getDbPool().query('SELECT id FROM memory_jobs')).rows,
    ).toEqual([]);
  });
  it('keeps an old automatic fragment manageable without injecting it or its original message', async () => {
    const a = await turn('session-a', '我打算考研');
    const source = await getCurrentMemorySource(
      (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [a.messageId],
        )
      ).rows[0].id,
    );
    const item = await withMemoryTransaction((db) =>
      insertMemoryItem(db, {
        scope: a.scope,
        content: '我打算考研',
        kind: 'plan',
        origin: 'automatic',
        source: source!,
        quote: '我打算考研',
      }),
    );
    expect((await listMemory('owner')).items[0]).toMatchObject({
      id: item.id,
      excluded_from_recall: true,
    });
    const b = await turn('session-b', '我以前有什么计划？');
    expect(
      (
        await prepare(
          b.scope,
          'session-b',
          [
            { kind: 'item', id: item.id, revision: item.revision },
            { kind: 'source', id: source!.id, revision: 1 },
          ],
          '考研',
        )
      ).excerpts,
    ).toEqual([]);
    const explicit = await createManualMemory('owner', {
      content: '我打算考研',
      kind: 'plan',
    });
    expect(explicit.excluded_from_recall).toBeUndefined();
    expect(
      (await prepare(b.scope, 'session-b')).excerpts.some(
        (row) => row.text === '我打算考研',
      ),
    ).toBe(true);
  });
  it('atomically captures submitted user statements and private identity before any assistant completion', async () => {
    const a = await turn('session-a', '我在杭州读研。');
    expect(a.scope.learningEnabled).toBe(true);
    const admitted = (
      await getDbPool().query(
        'SELECT input,memory_scope FROM turns WHERE request_id=$1',
        [a.requestId],
      )
    ).rows[0];
    expect(admitted.input).not.toHaveProperty('memoryScope');
    expect(admitted.memory_scope).toEqual(a.scope);
    const sources = (
      await getDbPool().query(
        'SELECT * FROM memory_sources WHERE message_id=$1',
        [a.messageId],
      )
    ).rows;
    expect(sources).toHaveLength(1);
    expect(
      (
        await getDbPool().query(
          "SELECT count(*)::int AS count FROM memory_jobs WHERE request_id=$1 AND kind='extract'",
          [a.requestId],
        )
      ).rows[0].count,
    ).toBe(1);
    const b = await turn('session-b', '我应该怎样安排学习？');
    const hydrated = await prepare(b.scope, 'session-b');
    expect(
      hydrated.excerpts.some((row) => row.text.includes('我在杭州读研')),
    ).toBe(true);
    expect(hydrated.excerpts.some((row) => row.text.includes('怎样安排'))).toBe(
      false,
    );
  });

  it('learns, renders core at read time, recalls and forgets on plain PostgreSQL', async () => {
    const a = await turn('session-a', '我喜欢咖啡。');
    const runner: MemoryTextRunner = async (request) => {
      const input = JSON.parse(request.input) as {
        sources: Array<{ id: string; subjectId: string; content: string }>;
      };
      return {
        text: JSON.stringify({
          candidates: input.sources.map((source) => ({
            sourceId: source.id,
            subjectId: source.subjectId,
            quote: source.content,
            content: source.content,
            kind: 'preference',
            assertionType: 'stated',
          })),
        }),
        usage: { inputTokens: 20, outputTokens: 5 },
      };
    };
    const policy = await getMemoryRuntimePolicy();
    for (let batch = 0; batch < 5; batch++) {
      const jobs = await claimMemoryJobs(policy, 10);
      if (!jobs.length) break;
      for (const job of jobs)
        await processMemoryJob(job, policy, {
          modelOptions: { runner, resolveModel: async () => runtime },
        });
    }
    expect(
      (
        await getDbPool().query(
          'SELECT kind,state FROM memory_jobs WHERE request_id=$1',
          [a.requestId],
        )
      ).rows,
    ).toEqual([{ kind: 'extract', state: 'succeeded' }]);
    const b = await turn('session-b', '我喜欢什么饮料？');
    const core = await prepare(b.scope, 'session-b');
    expect(
      core.excerpts.some(
        (excerpt) =>
          excerpt.automatic &&
          excerpt.reference.kind === 'item' &&
          excerpt.text.includes('咖啡'),
      ),
    ).toBe(true);
    const recalled = await search(b.scope, '咖啡');
    expect(recalled.status).toBe('ready');
    expect(
      recalled.excerpts.some((excerpt) => excerpt.text.includes('咖啡')),
    ).toBe(true);
    expect(await memoryStatus()).toMatchObject({
      active_items: 1,
      by_origin: { automatic: 1, manual: 0, explicit: 0 },
    });
    expect(await memoryStatus('owner')).toMatchObject({
      active_items: 1,
      indexed_items: 1,
    });
    const item = (await listMemory('owner')).items[0];
    await forgetManualMemory('owner', item.id, item.revision);
    expect((await search(b.scope, '咖啡')).excerpts).toEqual([]);
    expect(a.scope.ownerUserId).toBe(b.scope.ownerUserId);
  });

  it('bulk message reset revokes learned facts, source index and pending work, keeping manual memory', async () => {
    const learned = await turn('session-a', '我喜欢咖啡。');
    const runner: MemoryTextRunner = async (request) => {
      const input = JSON.parse(request.input) as {
        sources: Array<{ id: string; subjectId: string; content: string }>;
      };
      return {
        text: JSON.stringify({
          candidates: input.sources.map((source) => ({
            sourceId: source.id,
            subjectId: source.subjectId,
            quote: source.content,
            content: source.content,
            kind: 'preference',
            assertionType: 'stated',
          })),
        }),
        usage: { inputTokens: 20, outputTokens: 5 },
      };
    };
    const policy = await getMemoryRuntimePolicy();
    for (const job of await claimMemoryJobs(policy, 10))
      await processMemoryJob(job, policy, {
        modelOptions: { runner, resolveModel: async () => runtime },
      });
    const pending = await turn('session-b', '我住在杭州。');
    const manual = await createManualMemory('owner', {
      content: '我对花生过敏',
    });

    await resetUserMessages('owner');

    const items = (
      await getDbPool().query<{ id: string; status: string }>(
        "SELECT id,status FROM memory_items WHERE owner_user_id='owner'",
      )
    ).rows;
    expect(items.find((row) => row.id === manual.id)?.status).toBe('active');
    expect(
      items.filter((row) => row.id !== manual.id).map((row) => row.status),
    ).toEqual(['forgotten']);
    expect(
      (
        await getDbPool().query(
          "SELECT 1 FROM memory_index_entries WHERE owner_user_id='owner' AND object_kind='source'",
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await getDbPool().query(
          'SELECT state FROM memory_jobs WHERE request_id=$1',
          [pending.requestId],
        )
      ).rows,
    ).toEqual([{ state: 'cancelled' }]);
    expect(
      (
        await getDbPool().query(
          'SELECT 1 FROM memory_evidence e JOIN memory_sources s ON s.id=e.source_id WHERE s.message_id=$1 AND e.revoked_at IS NULL',
          [learned.messageId],
        )
      ).rowCount,
    ).toBe(0);
  });

  it('recalls an older relevant fact ahead of many newer partial matches', async () => {
    const target = await createManualMemory('owner', {
      content: '我女儿在准备考研。',
    });
    await getDbPool().query(
      "UPDATE memory_index_entries SET updated_at=clock_timestamp()-interval '1 day' WHERE object_id=$1",
      [target.id],
    );
    await getDbPool().query(
      `INSERT INTO memory_index_entries(owner_user_id,subject_id,object_kind,object_id,object_revision,search_text)
         SELECT 'owner','self:owner','item','noise-'||g,1,'今天的事情很多'||g FROM generate_series(1,150) g`,
    );
    const b = await turn('session-b', '随便聊聊。');
    const recalled = await search(b.scope, '我女儿考研的事怎么样了');
    expect(recalled.excerpts.map((row) => row.reference.id)).toContain(
      target.id,
    );
  });

  it('does not echo the current conversation back as a remembered source', async () => {
    const a = await turn('session-a', '我每年三月都会体检。');
    const sourceText = (hydration: MemoryHydration) =>
      hydration.excerpts.filter(
        (excerpt) =>
          excerpt.reference.kind === 'source' && excerpt.text.includes('体检'),
      );
    expect(sourceText(await search(a.scope, '体检', 'session-a'))).toEqual([]);
    expect(sourceText(await prepare(a.scope, 'session-a', [], '体检'))).toEqual(
      [],
    );
    const b = await turn('session-b', '我什么时候体检？');
    expect(sourceText(await search(b.scope, '体检', 'session-b'))).not.toEqual(
      [],
    );
  });

  it('rejects forged cross-user memory references', async () => {
    const saved = await createManualMemory('owner', {
      content: '我偏好简短回答。',
      kind: 'preference',
    });
    const ref = {
      kind: 'item' as const,
      id: saved.id,
      revision: saved.revision,
    };
    const other = await turn('session-other', '我能看哪些信息？');
    expect((await read(other.scope, [ref])).excerpts).toEqual([]);
  });

  it('forgets one supported statement without hiding an unrelated statement from the same source', async () => {
    const a = await turn('session-a', '我住在上海。我喜欢咖啡。');
    const row = (
      await getDbPool().query<{ id: string }>(
        'SELECT id FROM memory_sources WHERE message_id=$1',
        [a.messageId],
      )
    ).rows[0];
    const source = (await getCurrentMemorySource(row.id))!;
    const [location, coffee] = await withMemoryTransaction(async (db) => [
      await insertMemoryItem(db, {
        scope: a.scope,
        content: '我住在上海。',
        kind: 'fact',
        factKey: 'residence',
        origin: 'automatic',
        source,
        quote: '我住在上海。',
      }),
      await insertMemoryItem(db, {
        scope: a.scope,
        content: '我喜欢咖啡。',
        kind: 'preference',
        origin: 'automatic',
        source,
        quote: '我喜欢咖啡。',
      }),
    ]);
    await forgetManualMemory('owner', location.id, location.revision);
    const visible = await getCurrentMemorySource(source.id);
    expect(visible?.content).not.toContain('上海');
    expect(visible?.content).toContain('我喜欢咖啡。');
    const b = await turn('session-b', '我喜欢喝什么？');
    const hydrated = await read(b.scope, [
      { kind: 'item', id: coffee.id, revision: coffee.revision },
      { kind: 'source', id: source.id, revision: source.revision },
    ]);
    expect(hydrated.excerpts.some((row) => row.text.includes('咖啡'))).toBe(
      true,
    );
    expect(hydrated.excerpts.some((row) => row.text.includes('上海'))).toBe(
      false,
    );
    await expect(
      withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: a.scope,
          content: '我住在上海。',
          kind: 'fact',
          factKey: 'residence',
          origin: 'automatic',
          source,
          quote: '我住在上海。',
        }),
      ),
    ).rejects.toThrow();
  });

  it('merges a duplicate update while actually superseding the edited item', async () => {
    const first = await createManualMemory('owner', {
      content: '我喜欢长回答。',
      kind: 'preference',
    });
    const second = await createManualMemory('owner', {
      content: '我喜欢短回答。',
      kind: 'preference',
    });
    const pending = await turn('session-a', first.content);
    const pendingSource = (await getCurrentMemorySource(
      (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [pending.messageId],
        )
      ).rows[0].id,
    ))!;
    const changed = await updateManualMemory('owner', first.id, {
      content: second.content,
      revision: first.revision,
    });
    expect(changed.content).toBe(second.content);
    const active = await listMemory('owner');
    expect(
      active.items.filter((item) => item.content.includes('回答')),
    ).toHaveLength(1);
    expect(active.items.some((item) => item.content === first.content)).toBe(
      false,
    );
    const oldSource = (
      await getDbPool().query<{ source_id: string }>(
        'SELECT source_id FROM memory_evidence WHERE item_id=$1',
        [first.id],
      )
    ).rows[0];
    await forgetManualMemory('owner', changed.id, changed.revision);
    expect(
      (await getCurrentMemorySource(oldSource.source_id))?.content ?? '',
    ).not.toContain('长回答');
    await expect(
      withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: pending.scope,
          content: first.content,
          kind: 'preference',
          origin: 'automatic',
          source: pendingSource,
          quote: first.content,
        }),
      ),
    ).rejects.toThrow('被用户排除');
  });

  it('revokes old learning and read snapshots across clear, preserving Soul unless explicitly selected', async () => {
    await getDbPool().query(
      "UPDATE users SET soul_content='手工固定设定' WHERE id='owner'",
    );
    const a = await turn('session-a', '我准备考研。');
    const source = (
      await getDbPool().query<{ id: string }>(
        'SELECT id FROM memory_sources WHERE message_id=$1',
        [a.messageId],
      )
    ).rows[0];
    const original = (await getCurrentMemorySource(source.id))!;
    const settings = await clearMemory('owner', true);
    expect(settings.epoch).toBe(a.scope.epoch + 1);
    expect(
      (
        await getDbPool().query(
          "SELECT soul_content FROM users WHERE id='owner'",
        )
      ).rows[0].soul_content,
    ).toBe('手工固定设定');
    expect(
      (
        await getDbPool().query(
          "SELECT memory_context_generation FROM chat_sessions WHERE id='session-a'",
        )
      ).rows[0].memory_context_generation,
    ).toBe(1);
    await expect(prepare(a.scope, 'session-a')).rejects.toMatchObject({
      code: 'MEMORY.REVOKED',
    });
    await expect(
      withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: a.scope,
          content: '我准备考研。',
          kind: 'plan',
          origin: 'automatic',
          source: original,
          quote: '我准备考研。',
        }),
      ),
    ).rejects.toThrow();
  });

  it('does not resume old learning after an off/on cycle and still permits direct user edits', async () => {
    const a = await turn('session-a', '我在医院工作。');
    await getDbPool().query(
      "UPDATE memory_jobs SET state='running',lease_token='old-lease',lease_until=clock_timestamp()+interval '1 minute' WHERE request_id=$1",
      [a.requestId],
    );
    let settings = (await listMemory('owner')).settings;
    settings = await updateMemorySettings('owner', {
      revision: settings.revision,
      learning_enabled: false,
      chat_editing_enabled: false,
    });
    settings = await updateMemorySettings('owner', {
      revision: settings.revision,
      learning_enabled: true,
    });
    expect(settings.learning_enabled).toBe(true);
    expect(
      (
        await getDbPool().query(
          'SELECT state,lease_token,error_code FROM memory_jobs WHERE request_id=$1',
          [a.requestId],
        )
      ).rows,
    ).toEqual([
      {
        state: 'cancelled',
        lease_token: null,
        error_code: 'LEARNING_CHANGED',
      },
    ]);
    expect(await claimMemoryJobs(await getMemoryRuntimePolicy(), 10)).toEqual(
      [],
    );
    const manual = await createManualMemory('owner', {
      content: '手动保存的信息。',
    });
    expect(manual.content).toBe('手动保存的信息。');
    expect((await listMemory('owner')).settings.chat_editing_enabled).toBe(
      false,
    );
  });

  it('requires the admitted execution and preserves mutation idempotency without storing read bodies', async () => {
    const a = await turn('session-a', '请记住我喜欢简短回答。', {
      active: true,
    });
    const request = {
      epoch: 1,
      requestId: a.requestId,
      executionId: a.executionId,
      operation: {
        mode: 'remember' as const,
        content: '我喜欢简短回答。',
        kind: 'preference' as const,
        toolCallId: 'tool-call',
      },
    };
    const result = await executeMemoryOperation(request);
    expect(result.ok).toBe(true);
    expect(await executeMemoryOperation(request)).toEqual(result);
    expect((await listMemory('owner')).items).toHaveLength(1);
    await expect(
      executeMemoryOperation({ ...request, epoch: 2 }),
    ).rejects.toThrow();
    const receipts = (
      await getDbPool().query('SELECT result FROM memory_tool_results')
    ).rows;
    expect(JSON.stringify(receipts)).not.toContain('简短回答');
    if (result.ok && result.mode === 'remember')
      expect(
        (await getMemoryEvidence('owner', result.reference.id)).evidence[0]
          .quote,
      ).toBe('我喜欢简短回答。');
  });

  it('reserves platform budget atomically, binds job leases, and settles once', async () => {
    const scope = await ownerMemorySnapshot('owner');
    const policy = {
      ...DEFAULT_MEMORY_RUNTIME_POLICY,
      daily_token_budget: 100,
    };
    const attempts = await Promise.allSettled(
      Array.from({ length: 3 }, () =>
        reserveMemoryBudget({
          ownerUserId: 'owner',
          purpose: 'memory.extract',
          tokens: 60,
          policy,
        }),
      ),
    );
    const accepted = attempts.filter((result) => result.status === 'fulfilled');
    expect(accepted).toHaveLength(1);
    if (accepted[0].status !== 'fulfilled') throw new Error('No reservation');
    const reservation = accepted[0].value;
    const usage = {
      purpose: 'memory.extract',
      modelConfigId: 'synthetic',
      model: 'synthetic',
      durationMs: 1,
      usage: { inputTokens: 20, outputTokens: 10 },
    };
    await Promise.all([
      settleMemoryBudget(reservation, usage),
      settleMemoryBudget(reservation, usage),
    ]);
    expect(
      (
        await getDbPool().query(
          'SELECT used_tokens,reserved_tokens FROM memory_daily_budgets',
        )
      ).rows[0],
    ).toEqual({ used_tokens: '30', reserved_tokens: '0' });
    expect(
      (
        await getDbPool().query(
          'SELECT count(*)::int AS count FROM memory_calls',
        )
      ).rows[0].count,
    ).toBe(1);
    await expect(
      reserveMemoryBudget({
        ownerUserId: scope.ownerUserId,
        purpose: 'memory.extract',
        tokens: 1,
        policy,
        jobId: 'missing',
        jobLeaseToken: 'missing',
      }),
    ).rejects.toThrow();
  });

  it('retains full supporting evidence when one of multiple sources is excluded', async () => {
    const a = await turn('session-a', '我喜欢咖啡。');
    const b = await turn('session-b', '我喜欢咖啡。');
    const sources = (
      await getDbPool().query<{ id: string }>(
        'SELECT id FROM memory_sources WHERE message_id=ANY($1::text[])',
        [[a.messageId, b.messageId]],
      )
    ).rows;
    let itemId = '';
    for (const ref of sources) {
      const source = (await getCurrentMemorySource(ref.id))!;
      const item = await withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: a.scope,
          content: '我喜欢咖啡。',
          kind: 'preference',
          origin: 'automatic',
          source,
          quote: '我喜欢咖啡。',
        }),
      );
      itemId = item.id;
    }
    const { excludeMemorySource } = await import('#modules/memory/service');
    await excludeMemorySource('owner', sources[0].id);
    const found = await search(b.scope, '咖啡');
    expect(
      refs(found).some((ref) => ref.kind === 'item' && ref.id === itemId),
    ).toBe(true);
    expect((await getMemoryEvidence('owner', itemId)).evidence).toHaveLength(1);
  });

  it('masks every repeated forgotten quote and revokes overlapping unsupported evidence', async () => {
    const a = await turn('session-a', '我住在上海。我喜欢咖啡。我住在上海。');
    const source = (await getCurrentMemorySource(
      (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [a.messageId],
        )
      ).rows[0].id,
    ))!;
    const [fact, overlap, coffee] = await withMemoryTransaction(async (db) => [
      await insertMemoryItem(db, {
        scope: a.scope,
        content: '我住在上海。',
        origin: 'automatic',
        source,
        quote: '我住在上海。',
      }),
      await insertMemoryItem(db, {
        scope: a.scope,
        content: '我住在上海。我喜欢咖啡。',
        origin: 'automatic',
        source,
        quote: '我住在上海。我喜欢咖啡。',
      }),
      await insertMemoryItem(db, {
        scope: a.scope,
        content: '我喜欢咖啡。',
        kind: 'preference',
        origin: 'automatic',
        source,
        quote: '我喜欢咖啡。',
      }),
    ]);
    await forgetManualMemory('owner', fact.id, fact.revision);
    const visible = (await getCurrentMemorySource(source.id))!;
    expect(visible.content).not.toContain('上海');
    expect(visible.content).toContain('我喜欢咖啡。');
    const hydrated = await read(a.scope, [
      { kind: 'item', id: overlap.id, revision: overlap.revision },
      { kind: 'item', id: coffee.id, revision: coffee.revision },
      { kind: 'source', id: source.id, revision: source.revision },
    ]);
    expect(JSON.stringify(hydrated)).not.toContain('上海');
    expect(hydrated.excerpts.some((row) => row.text.includes('咖啡'))).toBe(
      true,
    );
    await getDbPool().query('DELETE FROM memory_sources WHERE id=$1', [
      source.id,
    ]);
    expect(
      (
        await getDbPool().query(
          'SELECT count(*)::int AS n FROM memory_exclusions WHERE source_ref=$1',
          [source.source_ref],
        )
      ).rows[0].n,
    ).toBeGreaterThan(0);
  });

  it('preserves source exclusion after physical deletion and reimport of the same message', async () => {
    const a = await turn('session-a', '这条来源必须排除。');
    const source = (await getCurrentMemorySource(
      (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [a.messageId],
        )
      ).rows[0].id,
    ))!;
    const { excludeMemorySource } = await import('#modules/memory/service');
    await excludeMemorySource('owner', source.id);
    await getDbPool().query('DELETE FROM memory_sources WHERE id=$1', [
      source.id,
    ]);
    const { captureMemorySource } = await import('#modules/memory/repository');
    const reimported = await withMemoryTransaction((db) =>
      captureMemorySource(db, {
        scope: a.scope,
        requestId: a.requestId,
        messageId: a.messageId,
        sessionId: 'session-a',
        content: a.input.userMessage,
        observedAt: new Date().toISOString(),
        backfillJobId: 'synthetic-import',
      }),
    );
    expect(reimported?.learning_enabled).toBe(false);
    expect(await getCurrentMemorySource(source.id)).toBeNull();
  });

  it('accepts remember evidence only from a user message of the current session and audience', async () => {
    const elsewhere = await turn('session-b', '我对花生过敏。');
    const a = await turn('session-a', '请记住我对花生过敏。', { active: true });
    const remember = (toolCallId: string, sourceMessageId?: string) =>
      executeMemoryOperation({
        epoch: 1,
        requestId: a.requestId,
        executionId: a.executionId,
        operation: {
          mode: 'remember',
          content: '我对花生过敏。',
          toolCallId,
          ...(sourceMessageId ? { sourceMessageId } : {}),
        },
      });
    await expect(
      remember('other-session', elsewhere.messageId),
    ).rejects.toMatchObject({ code: 'MEMORY.EVIDENCE_REQUIRED' });
    expect(await remember('own-message')).toMatchObject({
      ok: true,
      mode: 'remember',
    });
  });

  it('never lets automatic extraction supersede a manual fact, by proposal or by duplicate merge', async () => {
    const manual = await createManualMemory('owner', {
      content: '我住在北京。',
      kind: 'fact',
    });
    const a = await turn('session-a', '我住在上海。');
    const source = (await getCurrentMemorySource(
      (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [a.messageId],
        )
      ).rows[0].id,
    ))!;
    const extracted = () =>
      withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: a.scope,
          content: '我住在上海。',
          kind: 'fact',
          origin: 'automatic',
          source,
          quote: '我住在上海。',
          supersedesId: manual.id,
        }),
      );
    const first = await extracted();
    const duplicate = await extracted();
    expect(duplicate.id).toBe(first.id);
    expect(first.status).toBe('disputed');
    expect(
      (
        await getDbPool().query(
          'SELECT status,merged_into_id FROM memory_items WHERE id=$1',
          [manual.id],
        )
      ).rows[0],
    ).toEqual({ status: 'active', merged_into_id: null });
    const recalled = await prepare(
      a.scope,
      'session-b',
      [{ kind: 'source', id: source.id, revision: source.revision }],
      '住在哪里',
    );
    expect(recalled.excerpts.some(({ text }) => text.includes('北京'))).toBe(
      true,
    );
    expect(recalled.excerpts.some(({ text }) => text.includes('上海'))).toBe(
      false,
    );
  });

  it('keeps a corrected intake value authoritative and masks superseded and disputed source statements', async () => {
    const automatic = async (content: string, timestamp: string) => {
      const turnResult = await turn('session-a', content);
      await getDbPool().query(
        'UPDATE memory_sources SET observed_at=$2::timestamptz WHERE message_id=$1',
        [turnResult.messageId, timestamp],
      );
      const sourceId = (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [turnResult.messageId],
        )
      ).rows[0].id;
      const source = (await getCurrentMemorySource(sourceId))!;
      const item = await withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: turnResult.scope,
          content,
          kind: 'fact',
          factKey: 'birth_date',
          origin: 'automatic',
          source,
          quote: content,
        }),
      );
      return { ...turnResult, source, item };
    };
    const original = await automatic(
      '我出生于1990年。',
      new Date(Date.now() - 10_000).toISOString(),
    );
    const corrected = await updateManualMemory('owner', original.item.id, {
      content: '我出生于1991年。',
      revision: original.item.revision,
    });
    const pending = await turn('session-b', '我出生于1990年。我喜欢喝咖啡。');
    const pendingSource = (
      await getDbPool().query(
        'SELECT id FROM memory_sources WHERE message_id=$1',
        [pending.messageId],
      )
    ).rows[0].id;
    const beforeExtraction = await prepare(
      pending.scope,
      'session-a',
      [{ kind: 'source', id: pendingSource, revision: 1 }],
      '出生日期',
    );
    expect(
      beforeExtraction.excerpts.some(({ text }) => text.includes('1990')),
    ).toBe(false);
    expect(
      beforeExtraction.excerpts.some(({ text }) => text.includes('咖啡')),
    ).toBe(true);
    const repeat = await automatic(
      '我出生于1990年。',
      new Date(Date.now() + 100).toISOString(),
    );
    expect(repeat.item.status).toBe('disputed');
    const active = (await listMemory('owner')).items.filter(
      (item) => item.fact_key === 'birth_date',
    );
    expect(active.map(({ id, content }) => ({ id, content }))).toEqual([
      { id: corrected.id, content: '我出生于1991年。' },
    ]);
    const recalled = await prepare(
      repeat.scope,
      'session-b',
      [
        { kind: 'source', id: original.source.id, revision: 1 },
        { kind: 'source', id: repeat.source.id, revision: 1 },
      ],
      '我的出生日期是什么',
    );
    expect(recalled.excerpts.some(({ text }) => text.includes('1991'))).toBe(
      true,
    );
    expect(recalled.excerpts.some(({ text }) => text.includes('1990'))).toBe(
      false,
    );
    expect((await getCurrentMemorySource(original.source.id))?.content).toBe(
      '我出生于1990年。',
    );
  });

  it('retains automatically replaced statements as historical sources instead of erasing their timeline', async () => {
    const accepted = [];
    for (const content of ['我住在北京。', '我住在上海。']) {
      const turnResult = await turn('session-a', content);
      const sourceId = (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [turnResult.messageId],
        )
      ).rows[0].id;
      const source = (await getCurrentMemorySource(sourceId))!;
      const item = await withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: turnResult.scope,
          content,
          kind: 'fact',
          factKey: 'residence',
          origin: 'automatic',
          source,
          quote: content,
        }),
      );
      await getDbPool().query(
        'UPDATE memory_sources SET extracted_revision=revision WHERE id=$1',
        [source.id],
      );
      accepted.push({ ...turnResult, source, item });
    }
    const current = accepted[1];
    expect(
      (await listMemory('owner')).items.map(({ content }) => content),
    ).toEqual(['我住在上海。']);
    const original = await read(current.scope, [
      { kind: 'source', id: accepted[0].source.id, revision: 1 },
    ]);
    expect(original.excerpts[0]).toMatchObject({
      text: '我住在北京。',
      label: expect.stringContaining('当时陈述'),
    });
  });

  it('returns a recoverable conflict when an edit would replace a different active field owner', async () => {
    const profession = await createManualMemory('owner', {
      content: '我是一名外科医生。',
    });
    const workplace = await createManualMemory('owner', {
      content: '我在医院工作。',
    });
    await expect(
      updateManualMemory('owner', workplace.id, {
        content: '我是一名教师。',
        revision: workplace.revision,
      }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'MEMORY.FACT_CONFLICT',
    });
    expect(
      (await listMemory('owner')).items.map(({ id }) => id).sort(),
    ).toEqual([profession.id, workplace.id].sort());
  });

  it('inherits an existing field key before hashing an automatic replacement with a terse value', async () => {
    const first = await turn('session-a', '1990年');
    const add = async (
      accepted: Awaited<ReturnType<typeof turn>>,
      key?: string,
      previous?: string,
    ) => {
      const sourceId = (
        await getDbPool().query(
          'SELECT id FROM memory_sources WHERE message_id=$1',
          [accepted.messageId],
        )
      ).rows[0].id;
      const source = (await getCurrentMemorySource(sourceId))!;
      return withMemoryTransaction((db) =>
        insertMemoryItem(db, {
          scope: accepted.scope,
          content: source.content,
          kind: 'fact',
          factKey: key,
          supersedesId: previous,
          origin: 'automatic',
          source,
          quote: source.content,
        }),
      );
    };
    const original = await add(first, 'birth_date');
    const next = await turn('session-a', '1991年');
    const replacement = await add(next, undefined, original.id);
    expect(replacement.content_hash).toBe(
      (await import('#modules/memory/domain')).memoryContentHash(
        'fact',
        '1991年',
        'birth_date',
      ),
    );
    expect(replacement.search_terms).toContain('出生日期');
    expect((await add(next, 'birth_date')).id).toBe(replacement.id);
  });

  it('recalls an older profession through topic labels when the question uses different words', async () => {
    await createManualMemory('owner', {
      content: '我是一名外科医生。',
      kind: 'fact',
    });
    for (let index = 0; index < 60; index++)
      await createManualMemory('owner', {
        content: `我收藏的编号是样本第${index}号。`,
        kind: 'fact',
      });
    const scope = await ownerMemorySnapshot('owner');
    for (const query of ['外科医生', '我从事什么职业', '我是做什么工作的']) {
      const result = await prepare(scope, 'session-b', [], query);
      expect(
        result.excerpts.some(({ text }) => text === '我是一名外科医生。'),
      ).toBe(true);
    }
  });

  it('prepares one turn through the host path and drops the oldest supplied references over the cap', async () => {
    const long = await createManualMemory('owner', {
      content: '甲'.repeat(2000),
    });
    const a = await turn('session-a', '继续。', { active: true });
    const page = (offset: number) => ({
      kind: 'item' as const,
      id: long.id,
      revision: long.revision,
      offset,
      limit: 400,
    });
    const result = await executeMemoryOperation({
      epoch: 1,
      requestId: a.requestId,
      executionId: a.executionId,
      operation: {
        mode: 'prepare',
        references: Array.from({ length: 40 }, (_, i) => ({
          ...page(400 + i),
          limit: 1,
        })),
      },
    });
    if (!result.ok || result.mode !== 'prepare')
      throw new Error('Synthetic prepare failed');
    const offsets = result.hydration.excerpts
      .filter((excerpt) => !excerpt.automatic)
      .map((excerpt) => excerpt.reference.offset);
    expect(offsets.length).toBeGreaterThan(0);
    expect(offsets.every((offset) => offset! >= 404)).toBe(true);
    expect(offsets.at(-1)).toBe(439);
    expect((await getMemoryRuntimePolicy()).recall_max_results).toBe(
      DEFAULT_MEMORY_RUNTIME_POLICY.recall_max_results,
    );
    await updateMemorySettings('owner', {
      revision: (await listMemory('owner')).settings.revision,
      recall_enabled: false,
    });
    const disabled = await turn('session-b', '再继续。', { active: true });
    expect(
      await executeMemoryOperation({
        epoch: 1,
        requestId: disabled.requestId,
        executionId: disabled.executionId,
        operation: { mode: 'prepare', references: [] },
      }),
    ).toMatchObject({
      ok: true,
      mode: 'prepare',
      hydration: { status: 'disabled', excerpts: [] },
    });
  });
});
