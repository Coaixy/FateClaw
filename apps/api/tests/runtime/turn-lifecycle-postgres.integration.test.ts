import { randomUUID } from 'node:crypto';
import { it, expect, vi, beforeEach } from 'vitest';
import { isolatedDatabase } from '../isolated-db.js';
import {
  savePlatformModelConfig,
  getAdminModelKey,
  getPlatformModelSettings,
} from '#infrastructure/repositories/config-repository';
import {
  createChatSession,
  getRecentMessages,
  getChatSession,
  getChatSessionsForAdmin,
  getMessagesForAdmin,
  getUserById,
  getConversationLogSummaries,
  getVisibleWalletTransactionsByUserId,
  deleteUser,
  archiveChatSession,
  restoreArchivedChatSession,
} from '#infrastructure/db';
import {
  claimTurn,
  renewTurn,
  commitResult,
  takeResult,
  cancelTurn,
  type SharedTurn,
} from '#runtime/turns/queue';
import { executeTurn } from '#runtime/turns/worker';
import {
  beginAttempt,
  finishAttempt,
  loadRuntime,
} from '#runtime/turns/gateway';
import { loadTurnHistory } from '#runtime/turns/context';
import { deliverTurn } from '#runtime/turns/deliver';
import { readTurn } from '#runtime/turns/snapshot';
import { createHost } from '#runtime/turns/host';
import {
  sendOwnedChatSessionMessage,
  getOwnedChatSessionMessages,
  getOwnedOriginalBoard,
  listOwnedChatSessionBoards,
} from '#modules/chat/chat-session-service';
import { submitTurnOnce } from '#modules/chat/chat-submission';
import { searchOwnedBoards } from '#modules/chat/board-search';
import { findChartVersion } from '#infrastructure/repositories/chart-repository';
import {
  getOwnedUserSoulContent,
  updateOwnedUserSoulContent,
} from '#modules/profile/profile-service';
import { soulHash } from '#infrastructure/repositories/users-repository';
import { resetBillingScope } from '#modules/billing/billing-service';
import { DEFAULT_OWNED_CHAT_SESSION_TITLE } from '#shared/chat-session-title-policy';

const publish = vi.hoisted(() => vi.fn(async () => 1));
vi.mock('#infrastructure/redis', () => ({
  getRedis: () => ({ publish, get: async () => null }),
}));

isolatedDatabase(
  'one turn from admission through charge and recovery',
  (db) => {
    const owner = 'owner';
    const model = {
      displayName: 'synthetic',
      piApi: 'openai-completions' as const,
      baseUrl: 'http://127.0.0.1:1',
      modelName: 'synthetic-test',
      contextWindowTokens: 64000,
      enabled: true,
      weight: 1,
    };
    const config = {
      displayName: 'model',
      thinkingLevel: 'low' as const,
      inputTokenPricePerMillionCoins: 10,
      outputTokenPricePerMillionCoins: 20,
    };
    const reply = {
      type: 'response' as const,
      status: 'success' as const,
      text: '这是本轮回答。',
    };
    const msg = { inputKind: 'normal' as const, content: '本轮问题' };
    const open = (id: string, temporary = false) =>
      createChatSession({
        id,
        userId: owner,
        temporary,
        title: DEFAULT_OWNED_CHAT_SESSION_TITLE,
      });
    const send = (
      sessionId = 'one',
      input: Parameters<typeof sendOwnedChatSessionMessage>[2] = msg,
    ) => sendOwnedChatSessionMessage(owner, sessionId, input);
    const take = async () => {
      const row = await claimTurn();
      if (!row) throw Error('Expected an admitted turn');
      return row;
    };
    async function complete(row: SharedTurn) {
      expect(await commitResult(row, reply)).toBe(true);
      const ready = (await takeResult())!;
      expect(ready.request_id).toBe(row.request_id);
      await deliverTurn(ready);
    }
    beforeEach(async () => {
      await db().query(`TRUNCATE users,model_calls CASCADE;
      INSERT INTO users(id,created_at) VALUES('owner',now()),('other',now());
      UPDATE wallets SET purchased_coins=20 WHERE user_id='owner'`);
      publish.mockClear();
      const prior = await getPlatformModelSettings();
      await savePlatformModelConfig({
        ...config,
        revision: prior.pool.revision,
        enabled: true,
        nodes: [
          {
            ...model,
            id: prior.nodes[0]?.model.id,
            secretValue: 'synthetic-key-only-at-dispatch',
          },
        ],
      });
      await open('one');
    });
    it('blocks new submissions and any further dispatch after the site pauses model service', async () => {
      await open('other-chat');
      expect(await send()).toMatchObject({ ok: true });
      const row = await take();
      const node = (await loadRuntime(row)).poolNodes![0];
      await db().query(
        `UPDATE model_service SET enabled=false,revision=revision+1`,
      );
      expect(await send('other-chat')).toMatchObject({
        ok: false,
        statusCode: 503,
      });
      await expect(
        beginAttempt(row, {
          attemptId: randomUUID(),
          node,
          skillIds: [],
          estimatedInput: 100,
          maxOutput: 100,
        }),
      ).rejects.toMatchObject({ reason: 'withdrawn' });
      expect((await db().query('SELECT id FROM model_calls')).rowCount).toBe(0);
      expect((await db().query('SELECT * FROM turns')).rowCount).toBe(1);
    });
    it('rolls back the title, question, memory, chart and submission key if charge registration fails', async () => {
      await db().query(
        'ALTER TABLE turn_charges ADD CONSTRAINT fail_registration CHECK(input_rate<>10)',
      );
      const pasted = {
        inputKind: 'user_pasted_board' as const,
        content: '本轮问题',
        pastedBoard: {
          question: '本轮问题',
          category: '八字',
          content: '私有盘面',
        },
      };
      try {
        expect(await send('one', pasted)).toMatchObject({
          ok: false,
          statusCode: 502,
        });
        for (const table of [
          'turns',
          'messages',
          'charts',
          'chart_versions',
          'memory_sources',
          'turn_charges',
        ])
          expect((await db().query('SELECT * FROM ' + table)).rowCount).toBe(0);
        expect((await getChatSession('one'))?.title).toBe(
          DEFAULT_OWNED_CHAT_SESSION_TITLE,
        );
      } finally {
        await db().query(
          'ALTER TABLE turn_charges DROP CONSTRAINT fail_registration',
        );
      }
      expect(await send('one', pasted)).toMatchObject({
        ok: true,
        data: { session_title: '本轮问题' },
      });
    });
    it('deduplicates racing submissions, rejects changed content and another writer, and never persists model credentials or the full question twice', async () => {
      const submissionId = randomUUID();
      const submit = (content: string) =>
        submitTurnOnce(
          {
            userId: owner,
            sessionId: 'one',
            submissionId,
            input: { ...msg, content },
          },
          (reservedRequestId, submission) =>
            sendOwnedChatSessionMessage(
              owner,
              'one',
              { ...msg, content },
              { reservedRequestId, submission },
            ),
        );
      const both = await Promise.all([
        submit(msg.content),
        submit(msg.content),
      ]);
      expect(both.every((r) => r.ok)).toBe(true);
      expect(new Set(both.map((r) => r.ok && r.data.request_id)).size).toBe(1);
      expect(await submit('已更改')).toMatchObject({
        ok: false,
        statusCode: 409,
      });
      expect(await send()).toMatchObject({ ok: false, statusCode: 409 });
      expect(await archiveChatSession(owner, 'one')).toBe(false);
      await expect(deleteUser(owner)).rejects.toMatchObject({
        statusCode: 409,
      });
      const rows = (await db().query('select input,runtime from turns')).rows;
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toMatch(
        /synthetic-key-only-at-dispatch|apiKey|本轮问题|sessionBoardContexts|history/,
      );
      const row = await take();
      const runtime = await loadRuntime(row);
      expect(runtime.apiKey).toBe('synthetic-key-only-at-dispatch');
      expect(
        (await getAdminModelKey(runtime.poolNodes![0].modelConfigId))?.api_key,
      ).toBe(runtime.apiKey);
      expect(await getOwnedChatSessionMessages(owner, 'one', 20)).toMatchObject(
        {
          ok: true,
          data: { processing: true, processing_request_id: row.request_id },
        },
      );
      expect(
        await getOwnedChatSessionMessages('other', 'one', 20),
      ).toMatchObject({ ok: false, statusCode: 403 });
      const contents = await loadTurnHistory(row);
      expect(contents).toMatchObject({ userMessage: msg.content, history: [] });
      await complete(row);
      expect(await submit(msg.content)).toMatchObject({
        ok: true,
        data: { request_id: row.request_id },
      });
      expect(await getRecentMessages(owner, 'one', 10)).toHaveLength(2);
    });
    it('delivers once, uses the admitted price after edits, and recovers after a forced failure writing the answer', async () => {
      expect(await send()).toMatchObject({ ok: true });
      const row = await take();
      const node = (await loadRuntime(row)).poolNodes![0];
      const attemptId = randomUUID();
      await beginAttempt(row, {
        attemptId,
        node,
        skillIds: [],
        estimatedInput: 4000,
        maxOutput: 900,
      });
      await finishAttempt(row, {
        attemptId,
        outcome: 'success',
        known: true,
        input: 3000,
        output: 500,
      });
      await savePlatformModelConfig({
        ...config,
        revision: (await getPlatformModelSettings()).pool.revision,
        enabled: true,
        inputTokenPricePerMillionCoins: 1000,
        nodes: [{ ...model, id: node.modelConfigId }],
      });
      expect(
        await commitResult(row, {
          ...reply,
          usage: { promptTokens: 99999 },
          ownerUserId: 'other',
          sessionId: 'unrelated',
        }),
      ).toBe(true);
      const saved = (await takeResult())!;
      expect(saved.result).toMatchObject({
        ownerUserId: owner,
        sessionId: 'one',
        usage: { totalTokens: 3500 },
      });
      await deliverTurn({ ...saved, owner_user_id: 'other' });
      expect(
        (await db().query('select received_at from turn_charges')).rows[0]
          .received_at,
      ).toBeNull();
      await db().query(
        "ALTER TABLE messages ADD CONSTRAINT fail_reply CHECK(role='user')",
      );
      try {
        await expect(deliverTurn(saved)).rejects.toMatchObject({
          code: '23514',
        });
        expect(
          (await db().query('select state from turns')).rows[0].state,
        ).toBe('result_ready');
        expect(
          (await db().query('select received_at from turn_charges')).rows[0]
            .received_at,
        ).toBeNull();
      } finally {
        await db().query('ALTER TABLE messages DROP CONSTRAINT fail_reply');
      }
      await Promise.all([
        deliverTurn(saved),
        deliverTurn(saved),
        deliverTurn(saved),
      ]);
      expect(publish).toHaveBeenCalledOnce();
      expect(await getUserById(owner)).toMatchObject({
        purchased_coins: 19.96,
        reserved_coins: 0,
      });
      const logs = await getConversationLogSummaries(owner, 10, undefined, {
        requestId: row.request_id,
        result: 'success',
        charge: 'charged',
        q: 'owner',
      });
      expect(logs).toMatchObject([
        { question: msg.content, reply: reply.text, charged_coins: 0.04 },
      ]);
      const messages = await getRecentMessages(owner, 'one', 10);
      expect(messages).toHaveLength(2);
      expect(await getVisibleWalletTransactionsByUserId(owner)).toMatchObject([
        {
          amount_coins: -0.04,
          reply_session_id: 'one',
          reply_message_id: messages[0].id,
        },
      ]);
      expect(
        (await getChatSessionsForAdmin({ userId: owner })).sessions,
      ).toMatchObject([{ owner_user_id: owner, message_count: 2 }]);
      expect(
        (await getMessagesForAdmin({ userId: owner, sessionId: 'one' })).total,
      ).toBe(2);
      expect((await readTurn(owner, 'one', row.request_id))?.state).toBe(
        'completed',
      );
      expect(await archiveChatSession(owner, 'one')).toBe(true);
      expect(await getVisibleWalletTransactionsByUserId(owner)).toMatchObject([
        { reply_archived: true, reply_session_id: null },
      ]);
      expect(
        await restoreArchivedChatSession({ userId: 'other', sessionId: 'one' }),
      ).toBeUndefined();
      expect(
        (await restoreArchivedChatSession({ userId: owner, sessionId: 'one' }))
          ?.id,
      ).toBe('one');
      await deleteUser(owner);
      expect((await db().query('select * from messages')).rowCount).toBe(0);
      expect((await db().query('select * from turn_logs')).rowCount).toBe(0);
      expect(
        (await db().query('select actual_charge_coins from turn_charges')).rows,
      ).toEqual([{ actual_charge_coins: '0.04' }]);
    });

    it('fences an expired worker and commits only the new lease, even on a late response', async () => {
      expect(await send()).toMatchObject({ ok: true });
      const stale = await take();
      const node = (await loadRuntime(stale)).poolNodes![0];
      await db().query(
        "UPDATE turns SET lease_until=now()-interval '1 second'",
      );
      const candidates = (
        await Promise.all([claimTurn(), claimTurn(), claimTurn()])
      ).filter(Boolean);
      expect(candidates).toHaveLength(1);
      const fresh = candidates[0]!;
      expect(fresh.execution_epoch).toBe(stale.execution_epoch + 1);
      expect(await renewTurn(stale)).toBe(false);
      expect(await commitResult(stale, reply)).toBe(false);
      expect(
        await commitResult({ ...fresh, session_id: 'different' }, reply),
      ).toBe(false);
      await expect(
        beginAttempt(stale, {
          attemptId: randomUUID(),
          node,
          skillIds: [],
          estimatedInput: 100,
          maxOutput: 300,
        }),
      ).rejects.toMatchObject({ reason: 'withdrawn' });
      expect((await db().query('select id from model_calls')).rowCount).toBe(0);
      await complete(fresh);
      expect(await commitResult(stale, reply)).toBe(false);
      expect(await getRecentMessages(owner, 'one', 10)).toHaveLength(2);
    });
    it.each(['stopped', 'dispatched'] as const)(
      'never redispatches a %s turn after restart',
      async (mode) => {
        const submitted = await send();
        if (!submitted.ok) throw Error(submitted.error);
        if (mode === 'stopped')
          await cancelTurn(owner, 'one', submitted.data.request_id);
        if (mode === 'dispatched') {
          const prior = await take();
          const node = (await loadRuntime(prior)).poolNodes![0];
          await beginAttempt(prior, {
            attemptId: randomUUID(),
            node,
            skillIds: [],
            estimatedInput: 100,
            maxOutput: 300,
          });
          await db().query(
            "UPDATE turns SET lease_until=now()-interval '1 second'",
          );
        }
        const run = vi.fn();
        await executeTurn(await take(), run);
        expect(run).not.toHaveBeenCalled();
        const ready = (await takeResult())!;
        expect(ready.outcome).toBe(
          mode === 'stopped' ? 'user_stop' : 'interrupted',
        );
        await deliverTurn(ready);
        expect((await getUserById(owner))?.purchased_coins).toBe(20);
        expect(
          (
            await db().query(
              'select charge_state,held::float8 from turn_charges',
            )
          ).rows,
        ).toEqual([{ charge_state: 'charged', held: 0 }]);
      },
    );
    it('moves only a pinned board into a new conversation and keeps temporary boards out of search and other sessions', async () => {
      const cast = {
        inputKind: 'user_pasted_board' as const,
        content: '旧会话私人问题',
        pastedBoard: {
          question: '旧会话私人问题',
          category: '六爻',
          content: '固定盘面甲',
        },
      };
      const castInto = async (sessionId: string) => {
        expect(await send(sessionId, cast)).toMatchObject({ ok: true });
        const turn = await take();
        const chart = (await loadTurnHistory(turn)).sessionBoardContexts[0];
        await complete(turn);
        return chart.versionId;
      };
      const version = await castInto('one');
      await open('second');
      expect(
        await send('second', { ...msg, selectedVersionId: version }),
      ).toMatchObject({ ok: true });
      const later = await take();
      const context = await loadTurnHistory(later);
      expect(context).toMatchObject({
        userMessage: msg.content,
        history: [],
        sessionBoardContexts: [
          {
            versionId: version,
            promptText: '固定盘面甲',
            selectedByUser: true,
          },
        ],
      });
      expect(JSON.stringify(context)).not.toContain('旧会话私人问题');
      expect(JSON.stringify(context)).not.toContain(reply.text);
      expect(await getOwnedOriginalBoard('other', version)).toMatchObject({
        ok: false,
        statusCode: 404,
      });
      expect(await listOwnedChatSessionBoards(owner, 'second')).toMatchObject({
        ok: true,
        data: { boards: [{ version_id: version }] },
      });
      await complete(later);
      await open('temp', true);
      const privateVersion = await castInto('temp');
      expect(await findChartVersion(owner, privateVersion)).toBeUndefined();
      expect(
        await findChartVersion(owner, privateVersion, 'second'),
      ).toBeUndefined();
      expect(
        (await findChartVersion(owner, privateVersion, 'temp'))?.version_id,
      ).toBe(privateVersion);
      expect(await searchOwnedBoards(owner, { skill: 'pasted' })).toMatchObject(
        { ok: true, data: { items: [{ version_id: version }] } },
      );
      expect(
        await send('second', { ...msg, selectedVersionId: privateVersion }),
      ).toMatchObject({ ok: false, statusCode: 404 });
      expect(await findChartVersion('other', version)).toBeUndefined();
      await expect(
        db().query(
          'INSERT INTO chart_bookmarks(owner_id,version_id) VALUES($1,$2)',
          [owner, privateVersion],
        ),
      ).rejects.toMatchObject({ code: '23514' });
      await expect(
        db().query(`UPDATE turn_charts SET version_id=$1 WHERE request_id=$2`, [
          privateVersion,
          later.request_id,
        ]),
      ).rejects.toMatchObject({ code: '23514' });
      expect(
        await listOwnedChatSessionBoards(owner, 'second', [privateVersion]),
      ).toMatchObject({ ok: true, data: { boards: [] } });
      expect(
        await listOwnedChatSessionBoards(owner, 'second', [version]),
      ).toMatchObject({
        ok: true,
        data: { boards: [{ version_id: version }] },
      });
    });
    it('requires the exact profile hash, current lease and explicit editing permission, and blocks temporary access', async () => {
      const baseline = await getOwnedUserSoulContent(owner);
      expect(baseline).toMatchObject({
        ok: true,
        data: { content: '', sha256: soulHash('') },
      });
      expect(await send('one', { ...msg, memoryAction: 'soul' })).toMatchObject(
        { ok: true },
      );
      const row = await take();
      const soul = createHost(row, new AbortController()).host.soul;
      expect(await soul.canEdit()).toBe(true);
      const hash = soulHash(await soul.read());
      expect(
        await updateOwnedUserSoulContent(owner, '手动修改', hash),
      ).toMatchObject({ ok: true });
      expect(await soul.update('旧页面', hash)).toBe(false);
      expect(
        await updateOwnedUserSoulContent(owner, '冲突', hash),
      ).toMatchObject({ ok: false, statusCode: 409 });
      expect(await soul.update('已核对', soulHash('手动修改'))).toBe(true);
      await complete(row);
      await expect(soul.read()).rejects.toThrow();
      await open('temp', true);
      expect(
        await send('temp', { ...msg, memoryAction: 'soul' }),
      ).toMatchObject({ ok: false, statusCode: 409 });
      expect(await send('temp')).toMatchObject({ ok: true });
      const temp = await take();
      await expect(
        createHost(temp, new AbortController()).host.soul.read(),
      ).rejects.toThrow();
      await complete(temp);
      expect(await getOwnedUserSoulContent(owner)).toMatchObject({
        ok: true,
        data: { content: '已核对' },
      });
    });
    it('keeps the ledger and personal settings separate and rolls back a partially failed reset', async () => {
      expect(await send()).toMatchObject({ ok: true });
      await complete(await take());
      expect(
        await updateOwnedUserSoulContent(owner, '保留', soulHash('')),
      ).toMatchObject({ ok: true });
      await db().query(
        `ALTER TABLE memory_settings ADD CONSTRAINT fail_clear CHECK(epoch=1)`,
      );
      try {
        await expect(resetBillingScope(owner, 'all')).rejects.toMatchObject({
          code: '23514',
        });
        expect(await getRecentMessages(owner, 'one', 10)).toHaveLength(2);
        expect(await getOwnedUserSoulContent(owner)).toMatchObject({
          ok: true,
          data: { content: '保留' },
        });
      } finally {
        await db().query(
          'ALTER TABLE memory_settings DROP CONSTRAINT fail_clear',
        );
      }
      await resetBillingScope(owner, 'all');
      expect(await getOwnedUserSoulContent(owner)).toMatchObject({
        ok: true,
        data: { content: '' },
      });
      expect(await getRecentMessages(owner, 'one', 10)).toHaveLength(0);
      expect((await db().query('select * from turn_charges')).rowCount).toBe(1);
    });
  },
);
