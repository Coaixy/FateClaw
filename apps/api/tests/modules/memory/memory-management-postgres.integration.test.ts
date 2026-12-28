import { isolatedDatabase } from '../../isolated-db.js';
import { seedMemoryUsers, memoryStatement } from './fixture.js';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { getDbPool } from '#infrastructure/db-pool';
import {
  getCurrentMemorySource,
  insertMemoryItem,
  queueMemoryJob,
  withMemoryTransaction,
} from '#modules/memory/repository';
import { getMemorySettings } from '#modules/memory/service';
import {
  listMemorySessions,
  updateMemorySessionSettings,
} from '#modules/memory/session-settings';
import { memoryRoutes } from '#interfaces/http/memory-routes';

let app: FastifyInstance;
isolatedDatabase('memory settings and private HTTP integration', () => {
  beforeAll(async () => {
    app = Fastify({ logger: false });
    await app.register(fastifyJwt, {
      secret: 'synthetic-memory-management-jwt-secret',
    });
    app.decorateRequest('requireAuth', async function () {
      await this.jwtVerify();
    });
    await app.register(memoryRoutes, { prefix: '/api/memory' });
    await app.ready();
  }, 30_000);

  beforeEach(seedMemoryUsers);
  afterAll(async () => {
    await app?.close();
  });
  const headers = (owner = 'owner') => ({
    authorization: `Bearer ${app.jwt.sign({ userId: owner, authTokenVersion: 1 })}`,
  });

  async function turn(
    content: string,
    owner = 'owner',
    sessionId = owner === 'owner' ? 'session-a' : 'session-other',
    metadata?: Record<string, unknown>,
  ) {
    return memoryStatement(content, sessionId, undefined, metadata);
  }

  it('changes only the owner session switch using CAS and cancels automatic work while retaining explicit imports and history', async () => {
    const first = await turn('我喜欢简洁回答。');
    const second = await turn('我喜欢长回答。', 'owner', 'session-b');
    const originalSource = (await getCurrentMemorySource(first.sourceId))!;
    const retainedItem = await withMemoryTransaction((db) =>
      insertMemoryItem(db, {
        scope: first.scope,
        content: '我喜欢简洁回答。',
        kind: 'preference',
        origin: 'automatic',
        source: originalSource,
        quote: '我喜欢简洁回答。',
      }),
    );
    const settings = await getMemorySettings('owner');
    const grants = await withMemoryTransaction(async (db) => [
      await queueMemoryJob(db, {
        scope: first.scope,
        kind: 'extract',
        eventType: 'explicit_backfill_grant',
        key: 'explicit-grant',
        sourceId: first.sourceId,
        sourceRevision: 1,
      }),
      await queueMemoryJob(db, {
        scope: first.scope,
        kind: 'extract',
        eventType: 'user_message_committed',
        key: 'explicit-capture',
        sourceId: first.sourceId,
        sourceRevision: 1,
        payload: { backfillJobId: 'backfill' },
      }),
    ]);
    await getDbPool().query(
      "UPDATE memory_jobs SET state='running',lease_token='live-lease',lease_until=clock_timestamp()+interval '1 minute' WHERE request_id=$1 AND kind='extract'",
      [first.requestId],
    );
    const changed = await Promise.allSettled([
      updateMemorySessionSettings('owner', 'session-a', {
        learning_enabled: false,
        revision: 1,
      }),
      updateMemorySessionSettings('owner', 'session-a', {
        learning_enabled: false,
        revision: 1,
      }),
    ]);
    expect(
      changed.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const rejected = changed.find((result) => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason.code).toBe(
      'MEMORY.SESSION_CONFLICT',
    );
    expect(
      await updateMemorySessionSettings('owner', 'session-a', {
        learning_enabled: false,
        revision: 2,
      }),
    ).toMatchObject({ learning_enabled: false, revision: 2 });
    expect(
      (
        await getDbPool().query(
          "SELECT state,lease_token FROM memory_jobs WHERE request_id=$1 AND kind='extract'",
          [first.requestId],
        )
      ).rows,
    ).toEqual([{ state: 'cancelled', lease_token: null }]);
    expect(
      (
        await getDbPool().query(
          'SELECT state FROM memory_jobs WHERE request_id=$1',
          [second.requestId],
        )
      ).rows.every((row) => row.state === 'pending'),
    ).toBe(true);
    expect(
      (
        await getDbPool().query(
          'SELECT state FROM memory_jobs WHERE id=ANY($1::text[])',
          [grants],
        )
      ).rows,
    ).toEqual([{ state: 'pending' }, { state: 'pending' }]);
    expect(await getMemorySettings('owner')).toEqual(settings);
    expect(
      (
        await getDbPool().query(
          'SELECT content,status FROM memory_items WHERE id=$1',
          [retainedItem.id],
        )
      ).rows,
    ).toEqual([{ content: '我喜欢简洁回答。', status: 'active' }]);
    expect(
      (
        await getDbPool().query(
          "SELECT count(*)::int AS count FROM messages WHERE role='user'",
        )
      ).rows[0].count,
    ).toBe(2);
    expect(
      await updateMemorySessionSettings('owner', 'session-a', {
        learning_enabled: true,
        revision: 2,
      }),
    ).toMatchObject({ learning_enabled: true, revision: 3 });
    await expect(
      updateMemorySessionSettings('other', 'session-a', {
        learning_enabled: false,
        revision: 3,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('pages owner sessions with full timestamp precision and omits archived and temporary sessions', async () => {
    await getDbPool().query(
      "UPDATE chat_sessions SET deleted_at=clock_timestamp() WHERE user_id='owner'; INSERT INTO chat_sessions(id,user_id,title,updated_at)VALUES('a-latest','owner','较新会话','2026-10-31 03:40:55.123900+00'),('z-earlier','owner','较早会话','2026-10-31 03:40:55.123705+00'),('temporary','owner','临时会话',clock_timestamp());UPDATE chat_sessions SET temporary=true WHERE id='temporary'",
    );
    const first = await listMemorySessions('owner', { limit: 1 });
    expect(first.sessions.map((row) => row.id)).toEqual(['a-latest']);
    expect(
      JSON.parse(Buffer.from(first.next_cursor!, 'base64url').toString()).at,
    ).toBe('2026-10-31 03:40:55.1239+00');
    const second = await listMemorySessions('owner', {
      limit: 1,
      cursor: first.next_cursor!,
    });
    expect(second.sessions.map((row) => row.id)).toEqual(['z-earlier']);
    expect(second.next_cursor).toBeNull();
    expect(
      (await listMemorySessions('other')).sessions.map((row) => row.id),
    ).toEqual(['session-other']);
  });

  it('keeps the existing private auth hook and rejects unknown request fields before changing owned sessions', async () => {
    expect((await app.inject('/api/memory/sessions')).statusCode).toBe(401);
    for (const request of [
      {
        method: 'GET' as const,
        url: '/api/memory/sessions?owner_user_id=other',
      },
      {
        method: 'PATCH' as const,
        url: '/api/memory/sessions/session-a',
        payload: {
          learning_enabled: false,
          revision: 1,
          owner_user_id: 'other',
        },
      },
      {
        method: 'PATCH' as const,
        url: '/api/memory/sessions/session-a',
        payload: { learning_enabled: 'false', revision: 1 },
      },
    ])
      expect(
        (await app.inject({ ...request, headers: headers() })).statusCode,
      ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/memory/sessions/session-other',
          headers: headers(),
          payload: { learning_enabled: false, revision: 1 },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/memory/sessions/session-a',
          headers: headers(),
          payload: { learning_enabled: false, revision: 1 },
        })
      ).json(),
    ).toMatchObject({
      id: 'session-a',
      learning_enabled: false,
      revision: 2,
    });
  });
});
