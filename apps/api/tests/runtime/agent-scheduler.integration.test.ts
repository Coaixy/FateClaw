import Redis from 'ioredis';
import { AgentReadyTimeoutError } from '#shared/ipc-errors';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const { holder, ready, retain } = vi.hoisted(() => ({
  holder: { redis: undefined as unknown },
  ready: vi.fn(async (_accountId: string) => {}),
  retain: vi.fn((accountId: string) => `lease:${accountId}`),
}));
vi.mock('#infrastructure/redis', () => ({
  getRedis: () => holder.redis,
}));
vi.mock('#modules/system/runtime-policy', () => ({
  GLOBAL_AGENT_CONCURRENCY: 2,
  getLocalAgentRuntimePolicy: () => ({ maxProcesses: 4 }),
}));
vi.mock('#infrastructure/logger', () => ({
  logger: { warn: vi.fn() },
}));
vi.mock('#runtime/local-runner', () => ({
  getLocalAgentRuntimeStatus: () => [],
  ensureLocalAgentRunning: ready,
  retainLocalAgent: retain,
  releaseLocalAgent: vi.fn(async () => {}),
}));
vi.mock('#runtime/ipc-worker', () => ({
  getIpcWorkerStatus: () => ({ listenerAccounts: [], pendingAiChatCount: 0 }),
}));
import { collectRuntimeStatus } from '../../src/legacy/queue-audit.js';
import {
  acquireAgentExecution,
  releaseGlobalAgentSlot,
  resetAgentScheduler,
} from '#runtime/agent-scheduler';

const url = process.env.FATECLAW_TEST_SCHEDULER_REDIS_URL;
describe.skipIf(!url)('execution scheduling with real Redis', () => {
  let redis: Redis;
  const tasks = new Map<string, Promise<string>>();
  const cancelled = new Set<string>();
  beforeAll(() => {
    redis = new Redis(url!, { maxRetriesPerRequest: 1 });
    holder.redis = redis;
  });
  beforeEach(async () => {
    // This opt-in URL must identify a disposable Redis database.
    await redis.flushdb();
    ready.mockReset().mockResolvedValue(undefined);
    retain.mockClear();
    cancelled.clear();
    resetAgentScheduler();
  });
  afterEach(async () => {
    for (const id of tasks.keys()) cancelled.add(id);
    for (const id of tasks.keys()) await releaseGlobalAgentSlot(id);
    await Promise.allSettled(tasks.values());
    tasks.clear();
    await redis.flushdb();
  });
  afterAll(async () => {
    await redis.quit();
  });
  function submit(requestId: string, accountId: string, timeoutMs = 30_000) {
    const task = acquireAgentExecution({
      requestId,
      accountId,
      deadlineAtMs: Date.now() + timeoutMs,
      shouldContinue: () => !cancelled.has(requestId),
      onRuntimeReady: () => true,
    });
    tasks.set(requestId, task);
    void task.catch(() => {});
    return task;
  }

  it('separates local capacity and global slots and reports only live IPC queues', async () => {
    await submit('running', 'account-a');
    await redis.lpush('ipc:web:one:inbox', 'second', 'first');
    await redis.lpush('ipc:web:one:ai-chat:outbox', 'reply');
    await redis.lpush('ipc:web:one:inbox:member', 'legacy');
    await redis.lpush('ipc:web:one:outbox', 'legacy');
    await redis.zadd('agent:concurrency:waitq:member', 1, 'obsolete');
    await redis.set('agent:heartbeat:web:one', 1);
    const status = await collectRuntimeStatus();
    expect(status.localProcessLimit).toBe(4);
    expect(status.concurrency).toEqual({
      activeSlots: 1,
      limit: 2,
      waiters: 0,
    });
    expect(status.queues).toEqual([
      { key: 'ipc:web:one:inbox', depth: 2 },
      { key: 'ipc:web:one:ai-chat:outbox', depth: 1 },
    ]);
    expect(status.heartbeatAccounts).toEqual(['web:one']);
  });

  it('keeps startup and same-account waiting outside global execution capacity', async () => {
    let finishStartup!: () => void;
    ready.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishStartup = resolve;
        }),
    );
    const first = submit('first', 'account-a');
    await vi.waitFor(() => expect(finishStartup).toBeTypeOf('function'));
    expect(await redis.zcard('agent:concurrency:active')).toBe(0);
    await submit('other', 'account-b');
    const second = submit('second', 'account-a');
    await vi.waitFor(async () =>
      expect(await redis.zcard('agent:runtime:wait:account-a')).toBe(1),
    );
    expect(ready).toHaveBeenCalledTimes(2);
    expect(await redis.zcard('agent:concurrency:active')).toBe(1);
    finishStartup();
    await first;
    const releasedAt = Date.now();
    await releaseGlobalAgentSlot('first');
    await second;
    expect(Date.now() - releasedAt).toBeLessThan(1_000);
    expect(await redis.get('agent:runtime:active:account-a')).toMatch(
      /^second:/,
    );
    await releaseGlobalAgentSlot('first');
    expect(await redis.get('agent:runtime:active:account-a')).toMatch(
      /^second:/,
    );
  });

  it('keeps a single ordered queue under saturation and ignores obsolete priorities', async () => {
    await submit('first', 'account-a');
    await submit('second', 'account-b');
    const queue = 'agent:concurrency:waitq:normal';
    const oldQueue = 'agent:concurrency:waitq:member';
    await redis.zadd(oldQueue, 1, 'obsolete');
    await redis.hset(
      'agent:concurrency:wait:heartbeat',
      'obsolete',
      Date.now(),
    );
    const earlier = submit('earlier', 'account-c');
    await vi.waitFor(async () => expect(await redis.zcard(queue)).toBe(1));
    const later = submit('later', 'account-d');
    await vi.waitFor(async () =>
      expect(await redis.zrange(queue, 0, -1)).toEqual(['earlier', 'later']),
    );
    await releaseGlobalAgentSlot('first');
    await earlier;
    expect(await redis.zscore('agent:concurrency:active', 'later')).toBeNull();
    await releaseGlobalAgentSlot('second');
    await later;
    expect(await redis.zcard(queue)).toBe(0);
    expect(await redis.zcard(oldQueue)).toBe(1);
  });

  it('clears expired global waiters and skips stale heads on the next turn', async () => {
    await submit('first', 'account-a');
    await submit('second', 'account-b');
    const waiting = submit('timeout', 'account-c', 300);
    await vi.waitFor(async () =>
      expect(await redis.zcard('agent:concurrency:waitq:normal')).toBe(1),
    );
    await expect(waiting).rejects.toThrow('请求已取消或超时');
    expect(await redis.zcard('agent:concurrency:waitq:normal')).toBe(0);
    expect(await redis.hlen('agent:concurrency:wait:heartbeat')).toBe(0);
    expect(await redis.get('agent:runtime:active:account-c')).toBeNull();
    await releaseGlobalAgentSlot('first');
    await redis.zadd('agent:concurrency:waitq:normal', 0, 'dead');
    await expect(submit('next', 'account-c')).resolves.toBe('next');
    expect(await redis.zcard('agent:concurrency:waitq:normal')).toBe(0);
  });

  it('does not release replacement capacity when an earlier admission resumes cleanup', async () => {
    await submit('recoverable', 'account-a');
    const oldToken = await redis.hget(
      'agent:runtime:owner:recoverable',
      'token',
    );
    await releaseGlobalAgentSlot('recoverable');
    await submit('recoverable', 'account-a');
    await releaseGlobalAgentSlot('recoverable', oldToken!);
    expect(
      await redis.zscore('agent:concurrency:active', 'recoverable'),
    ).not.toBeNull();
    expect(
      await redis.hget('agent:runtime:owner:recoverable', 'token'),
    ).not.toBe(oldToken);
  });

  it('cancels an account waiter without starting a runtime or leaking its queue entry', async () => {
    await submit('first', 'account-a');
    const waiting = submit('cancelled', 'account-a');
    await vi.waitFor(async () =>
      expect(await redis.zcard('agent:runtime:wait:account-a')).toBe(1),
    );
    cancelled.add('cancelled');
    await releaseGlobalAgentSlot('cancelled');
    await expect(waiting).rejects.toThrow('请求已取消或超时');
    expect(ready).toHaveBeenCalledTimes(1);
    expect(await redis.zcard('agent:runtime:wait:account-a')).toBe(0);
    expect(await redis.get('agent:runtime:active:account-a')).toMatch(
      /^first:/,
    );
  });

  it('never retries a cancelled or nearly expired startup', async () => {
    ready.mockImplementationOnce(async () => {
      cancelled.add('cancelled');
      throw new AgentReadyTimeoutError(20_000);
    });
    await expect(submit('cancelled', 'account-a')).rejects.toThrow(
      '请求已取消或超时',
    );
    expect(ready).toHaveBeenCalledTimes(1);
    ready.mockRejectedValueOnce(new AgentReadyTimeoutError(60_000));
    await expect(submit('expires', 'account-a')).rejects.toBeInstanceOf(
      AgentReadyTimeoutError,
    );
    expect(ready).toHaveBeenCalledTimes(2);
    expect(await redis.get('agent:runtime:active:account-a')).toBeNull();
    expect(await redis.zcard('agent:concurrency:active')).toBe(0);
  });

  it('evicts dead account waiters and releases ownership on runtime startup failure', async () => {
    await redis.zadd('agent:runtime:wait:account-a', 0, 'dead');
    ready.mockRejectedValueOnce(new Error('synthetic startup failure'));
    await expect(submit('failed', 'account-a')).rejects.toThrow(
      'synthetic startup failure',
    );
    expect(await redis.get('agent:runtime:active:account-a')).toBeNull();
    expect(await redis.zcard('agent:concurrency:active')).toBe(0);
    await expect(submit('replacement', 'account-a')).resolves.toBe(
      'replacement',
    );
  });
});
