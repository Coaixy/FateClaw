import { beforeEach, expect, it, vi } from 'vitest';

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
import { listPaipanRegistry } from '#modules/chat/paipan-registry';
import { seedOfficialSkills } from '#infrastructure/repositories/skill-catalog-repository';
import { deleteUser } from '#infrastructure/db';
import { findChartVersion } from '#infrastructure/repositories/chart-repository';
import { isolatedDatabase } from '../../isolated-db.js';
import { getDbPool } from '#infrastructure/db-pool';
import { createChatSession } from '#infrastructure/repositories/chat-repository';
import {
  commitDirectPaipanForOwnedUser,
  previewDirectPaipanForOwnedUser,
} from '#modules/chat/paipan-service';

isolatedDatabase('direct paipan commit with PostgreSQL', () => {
  const previews = new Map<string, string>();
  beforeEach(async () => {
    previews.clear();
    await seedOfficialSkills(listPaipanRegistry().map((s) => s.name));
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

  it('links immutable revisions, restricts parent visibility and rejects a competing revision', async () => {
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
      input: { method: 'manual', yao: '777777', datetime: '2026-02-20 10:20' },
      revisionOf: { sessionId, versionId: saved.data.version_id },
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
      parentId: saved.data.version_id,
      rootId: saved.data.version_id,
      generation: 2,
      changed: ['datetime'],
    });
    const competing = await previewDirectPaipanForOwnedUser({
      ...request,
      input: { ...request.input, datetime: '2026-02-21 10:20' },
    });
    if (!competing.ok) throw Error(competing.error);
    const save = () =>
      commitDirectPaipanForOwnedUser('owner', {
        target: 'current_session',
        previewId,
        sessionId,
      });
    const child = await save();
    if (!child.ok) throw Error(child.error);
    expect(child.data.resultMessage.id).not.toBe(original.id);
    expect(child.data.resultMessage.artifacts![0].revision).toEqual(
      skillContextEntry.revision,
    );
    expect(await save()).toEqual(child);
    expect(
      await commitDirectPaipanForOwnedUser('owner', {
        target: 'library',
        previewId: competing.data.previewId,
      }),
    ).toMatchObject({ ok: false, statusCode: 409 });
    expect(
      (await findChartVersion('owner', saved.data.version_id))?.entry,
    ).toEqual(original.artifacts![0]);
    await expect(
      getDbPool().query('UPDATE chart_versions SET output=$2 WHERE id=$1', [
        saved.data.version_id,
        'changed',
      ]),
    ).rejects.toThrow('immutable');
  });

  it('saves a random draw without creating messages and never redraws on retry', async () => {
    const preview = await previewDirectPaipanForOwnedUser({
      userId: 'owner',
      skill: 'iching-paipan',
      input: { method: 'dayan', datetime: '2026-02-21 10:20' },
    });
    if (!preview.ok) throw Error(preview.error);
    const request = {
      target: 'library',
      previewId: preview.data.previewId,
    } as const;
    const saved = await commitDirectPaipanForOwnedUser('owner', request);
    if (!saved.ok) throw Error(saved.error);
    expect(saved.data).not.toHaveProperty('session');
    await expectRowCounts(0, 0, 1);
    expect(await commitDirectPaipanForOwnedUser('owner', request)).toEqual(
      saved,
    );
    expect(
      (await findChartVersion('owner', saved.data.version_id))?.entry,
    ).toEqual(preview.data.skillContextEntry);
    expect(
      await findChartVersion('other-user', saved.data.version_id),
    ).toBeUndefined();
  });

  async function previewRequest(userId?: string) {
    const preview = await previewDirectPaipanForOwnedUser({
      userId,
      skill: 'iching-paipan',
      input: { method: 'manual', yao: '777777', datetime: '2026-02-19 10:20' },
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
             (SELECT count(*)::int FROM chart_saves) AS receipts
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

    await deleteUser('owner');
    await expect(
      commitDirectPaipanForOwnedUser('other-user', request),
    ).resolves.toMatchObject({ ok: false, statusCode: 410 });
    await expectRowCounts(0, 0, 1);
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
    expect(first.data.resultMessage.artifacts![0]).toEqual(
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
      title: 'Existing chat',
    });
    const request = {
      target: 'current_session',
      sessionId,
      previewId: (await previewRequest('owner')).previewId,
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
    await expectRowCounts(1, 2, 1);
  });
});
