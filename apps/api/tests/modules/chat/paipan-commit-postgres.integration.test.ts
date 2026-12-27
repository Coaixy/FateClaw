import { submitTurnOnce } from '#modules/chat/chat-submission';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const { redisGet, redisSet, redisDel } = vi.hoisted(() => ({
  redisGet: vi.fn<(key: string) => Promise<string | null>>(),
  redisSet: vi.fn<(key: string, record: string) => Promise<string>>(),
  redisDel: vi.fn<(key: string) => Promise<number>>(),
}));

vi.mock('#infrastructure/redis', () => ({
  getRedis: () => ({ get: redisGet, set: redisSet, del: redisDel }),
}));
vi.mock('#infrastructure/logger', () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('#modules/chat/paipan-runtime', () => ({
  DirectPaipanError: class extends Error {},
  isDirectPaipanSkill: (name: string) => name === 'iching-paipan',
  executeDirectPaipan: async ({
    input,
  }: {
    input: Record<string, unknown>;
  }) => ({
    skill: { dir: 'iching-paipan' },
    requestSummary: 'Test board request',
    sessionTitle: 'Test chart',
    skillContextEntry: {
      skill: 'iching-paipan',
      output: 'Test chart details',
      chartInput: input,
    },
  }),
}));

import { closeDbPool, getDbPool, initDbPool } from '#infrastructure/db-pool';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import { createChatSession } from '#infrastructure/repositories/chat-repository';
import {
  commitDirectPaipanForOwnedUser,
  previewDirectPaipanForOwnedUser,
} from '#modules/chat/paipan-service';

// Only an explicitly disposable server with CREATE DATABASE permission is used.
const databaseUrl = process.env.FATECLAW_TEST_MIGRATIONS_DATABASE_URL;

describe.skipIf(!databaseUrl)('direct paipan commit with PostgreSQL', () => {
  const databaseName = `fateclaw_paipan_test_${randomUUID().replaceAll('-', '')}`;
  const previews = new Map<string, string>();
  let admin: pg.Pool | undefined;

  beforeAll(async () => {
    admin = new pg.Pool({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 5_000,
    });
    await admin.query(`CREATE DATABASE "${databaseName}"`);
    const url = new URL(databaseUrl!);
    url.pathname = `/${databaseName}`;
    const db = await initDbPool(url.toString()).connect();
    try {
      await runDatabaseMigrations(db);
    } finally {
      db.release();
    }
  });

  afterAll(async () => {
    await closeDbPool();
    if (admin) {
      await admin.query(`DROP DATABASE IF EXISTS "${databaseName}"`);
      await admin.end();
    }
  });

  beforeEach(async () => {
    previews.clear();
    vi.resetAllMocks();
    redisGet.mockImplementation(async (key) => previews.get(key) ?? null);
    redisSet.mockImplementation(async (key, record) => {
      previews.set(key, record);
      return 'OK';
    });
    redisDel.mockImplementation(async (key) => Number(previews.delete(key)));
    await getDbPool().query('TRUNCATE users CASCADE');
    await getDbPool().query(
      "INSERT INTO users (id, created_at) VALUES ('owner', now()), ('other-user', now())",
    );
  });

  it('links immutable revisions, restricts parent visibility and prevents cross-session commits', async () => {
    const saved = await commitDirectPaipanForOwnedUser(
      'owner',
      await previewRequest('owner'),
    );
    if (!saved.ok) throw Error(saved.error);
    const original = saved.data.resultMessage;
    const sessionId = saved.data.session.id;
    const request = {
      userId: 'owner',
      skill: 'iching-paipan',
      input: { datetime: '2026-02-20 10:20' },
      revisionOf: { sessionId, messageId: original.id },
    };
    expect(
      (
        await previewDirectPaipanForOwnedUser({
          ...request,
          userId: 'other-user',
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await previewDirectPaipanForOwnedUser({
          ...request,
          skill: 'qimen-paipan',
        })
      ).ok,
    ).toBe(false);
    const preview = await previewDirectPaipanForOwnedUser(request);
    if (!preview.ok) throw Error(preview.error);
    const { previewId, skillContextEntry } = preview.data;
    expect(skillContextEntry.revision).toEqual({
      parentId: original.id,
      rootId: original.id,
      generation: 2,
      changed: ['datetime'],
    });
    expect(
      (
        await commitDirectPaipanForOwnedUser('owner', {
          target: 'new_session_from_preview',
          previewId,
        })
      ).ok,
    ).toBe(false);
    const save = () =>
      commitDirectPaipanForOwnedUser('owner', {
        target: 'current_session',
        previewId,
        sessionId,
      });
    const child = await save();
    if (!child.ok) throw Error(child.error);
    expect(child.data.resultMessage.id).not.toBe(original.id);
    expect(
      JSON.parse(child.data.resultMessage.tool_context!)[0].revision,
    ).toEqual(skillContextEntry.revision);
    expect(await save()).toEqual(child);
    expect(
      (
        await getDbPool().query(
          'select tool_context from messages where id=$1',
          [original.id],
        )
      ).rows[0].tool_context,
    ).toBe(original.tool_context);
  });

  async function previewRequest(userId?: string) {
    const preview = await previewDirectPaipanForOwnedUser({
      userId,
      skill: 'iching-paipan',
      input: {},
    });
    if (!preview.ok) throw new Error(preview.error);
    return {
      target: 'new_session_from_preview',
      previewId: preview.data.previewId,
    } as const;
  }

  async function expectRowCounts(
    sessions: number,
    messages: number,
    receipts: number,
  ) {
    const { rows } = await getDbPool().query(`
      SELECT (SELECT count(*)::int FROM chat_sessions) AS sessions,
             (SELECT count(*)::int FROM messages) AS messages,
             (SELECT count(*)::int FROM direct_paipan_commits) AS receipts
    `);
    expect(rows).toEqual([{ sessions, messages, receipts }]);
  }

  async function rejectBoardResult() {
    await getDbPool()
      .query(`ALTER TABLE messages ADD CONSTRAINT test_no_board_result
      CHECK (metadata->>'kind' <> 'board_result')`);
  }

  async function restoreBoardResult() {
    await getDbPool().query(
      'ALTER TABLE messages DROP CONSTRAINT test_no_board_result',
    );
  }

  it('commits a preview exactly once when two requests have both read Redis', async () => {
    const request = await previewRequest();
    const bothRead = Promise.withResolvers<void>();
    let reads = 0;
    const readConcurrently = async (key: string) => {
      const preview = previews.get(key) ?? null;
      if (++reads === 2) bothRead.resolve();
      await bothRead.promise;
      return preview;
    };
    redisGet
      .mockImplementationOnce(readConcurrently)
      .mockImplementationOnce(readConcurrently);

    const [first, duplicate] = await Promise.all([
      commitDirectPaipanForOwnedUser('owner', request),
      commitDirectPaipanForOwnedUser('owner', request),
    ]);
    expect(first.ok).toBe(true);
    expect(duplicate).toEqual(first);
    expect(previews.size).toBe(0);
    await expectRowCounts(1, 2, 1);

    redisGet.mockRejectedValue(new Error('Redis unavailable'));
    await expect(
      commitDirectPaipanForOwnedUser('owner', request),
    ).resolves.toEqual(first);
    await expect(
      commitDirectPaipanForOwnedUser('other-user', request),
    ).resolves.toMatchObject({
      ok: false,
      statusCode: 403,
    });
  });

  it('rolls back the receipt, session and first message when the second message fails', async () => {
    const request = await previewRequest('owner');
    await rejectBoardResult();
    try {
      await expect(
        commitDirectPaipanForOwnedUser('owner', request),
      ).resolves.toMatchObject({
        ok: false,
        statusCode: 500,
      });
      await expectRowCounts(0, 0, 0);
      expect(previews.size).toBe(1);
    } finally {
      await restoreBoardResult();
    }

    await expect(
      commitDirectPaipanForOwnedUser('owner', request),
    ).resolves.toMatchObject({ ok: true });
    await expectRowCounts(1, 2, 1);
  });

  it('keeps a guest preview bound to its first submitter when Redis cleanup fails', async () => {
    const request = await previewRequest();
    redisDel.mockRejectedValue(new Error('Redis unavailable'));
    const saved = await commitDirectPaipanForOwnedUser('owner', request);
    if (!saved.ok) throw new Error(saved.error);
    expect(previews.size).toBe(1);

    await getDbPool().query(
      'UPDATE chat_sessions SET deleted_at=now() WHERE id=$1',
      [saved.data.session.id],
    );
    await expect(
      commitDirectPaipanForOwnedUser('owner', request),
    ).resolves.toMatchObject({ ok: false, statusCode: 410 });
    await expect(
      commitDirectPaipanForOwnedUser('other-user', request),
    ).resolves.toMatchObject({ ok: false, statusCode: 403 });
    await expectRowCounts(1, 2, 1);

    // Deleting the account removes its data but must not reactivate a cached guest preview.
    const db = await getDbPool().connect();
    try {
      await db.query('BEGIN');
      await db.query("DELETE FROM messages WHERE user_id='owner'");
      await db.query("DELETE FROM chat_sessions WHERE user_id='owner'");
      await db.query("DELETE FROM users WHERE id='owner'");
      await db.query('COMMIT');
    } finally {
      db.release();
    }
    await expect(
      commitDirectPaipanForOwnedUser('other-user', request),
    ).resolves.toMatchObject({ ok: false, statusCode: 410 });
    await expectRowCounts(0, 0, 1);
  });

  it('R01 reserves a submission before admission and replays the receipt without a second charge', async () => {
    const session = await createChatSession({
      id: 'test-receipts',
      accountId: 'web:owner',
      userId: 'owner',
      title: 'test',
    });
    const args = {
      userId: 'owner',
      sessionId: session.id,
      submissionId: randomUUID(),
      input: { content: 'question', inputKind: 'normal' as const },
    };
    const send = vi.fn(
      async (requestId: string, key: { id: string; hash: string }) => {
        const result = await getDbPool().query(
          `INSERT INTO chat_submissions(user_id,submission_id,session_id,request_id,input_hash,accepted)
        VALUES('owner',$1,$2,$3,$4,true) ON CONFLICT DO NOTHING`,
          [key.id, session.id, requestId, key.hash],
        );
        return result.rowCount
          ? {
              ok: true as const,
              data: {
                accepted: true as const,
                text: '',
                request_id: requestId,
              },
            }
          : { ok: false as const, statusCode: 409, error: 'already claimed' };
      },
    );
    const [one, two] = await Promise.all([
      submitTurnOnce(args, send),
      submitTurnOnce(args, send),
    ]);
    expect(
      (
        await getDbPool().query(
          'SELECT * FROM chat_submissions WHERE submission_id=$1',
          [args.submissionId],
        )
      ).rowCount,
    ).toBe(1);
    expect(one).toEqual(two);
    const accepted = one.ok ? one : two;
    expect(accepted.ok).toBe(true);
    expect(await submitTurnOnce(args, send)).toEqual(accepted);
    expect(
      await submitTurnOnce(
        { ...args, input: { ...args.input, content: 'changed' } },
        send,
      ),
    ).toMatchObject({ ok: false, statusCode: 409 });
    expect(
      await submitTurnOnce({ ...args, userId: 'other-user' }, send),
    ).toMatchObject({ ok: false, statusCode: 404 });
    expect(
      (
        await getDbPool().query(
          'SELECT * FROM chat_submissions WHERE submission_id=$1',
          [args.submissionId],
        )
      ).rowCount,
    ).toBe(1);
  });

  it('appends the preview once, keeps its original result and rejects a different destination', async () => {
    const start = await commitDirectPaipanForOwnedUser(
      'owner',
      await previewRequest('owner'),
    );
    if (!start.ok) throw new Error(start.error);
    const { previewId } = await previewRequest('owner');
    const stored = JSON.parse(
      previews.get('direct-paipan:preview:' + previewId)!,
    );
    const request = {
      target: 'current_session',
      sessionId: start.data.session.id,
      previewId,
    } as const;
    const [first, second] = await Promise.all([
      commitDirectPaipanForOwnedUser('owner', request),
      commitDirectPaipanForOwnedUser('owner', request),
    ]);
    if (!first.ok || !second.ok) throw new Error('preview append failed');
    expect(second.data.resultMessage.id).toEqual(first.data.resultMessage.id);
    expect(JSON.parse(first.data.resultMessage.tool_context!)[0]).toEqual(
      stored.skillContextEntry,
    );
    expect(
      (
        await commitDirectPaipanForOwnedUser('owner', {
          target: 'new_session_from_preview',
          previewId,
        })
      ).ok,
    ).toBe(false);
    expect(
      (await commitDirectPaipanForOwnedUser('other-user', request)).ok,
    ).toBe(false);
    await expectRowCounts(1, 4, 2);
  });

  it('rolls back a partial current-session write and preserves the original session', async () => {
    const sessionId = 'owned-session';
    await createChatSession({
      id: sessionId,
      userId: 'owner',
      accountId: 'web:owner',
      title: 'Existing chat',
    });
    const request = {
      target: 'current_session',
      sessionId,
      skill: 'iching-paipan',
      input: {},
    } as const;

    await rejectBoardResult();
    try {
      await expect(
        commitDirectPaipanForOwnedUser('owner', request),
      ).resolves.toMatchObject({ ok: false, statusCode: 500 });
      await expectRowCounts(1, 0, 0);
    } finally {
      await restoreBoardResult();
    }

    await expect(
      commitDirectPaipanForOwnedUser('other-user', request),
    ).resolves.toMatchObject({ ok: false, statusCode: 403 });
    await expect(
      commitDirectPaipanForOwnedUser('owner', request),
    ).resolves.toMatchObject({
      ok: true,
      data: { session: { id: sessionId } },
    });
    await expectRowCounts(1, 2, 0);
  });
});
