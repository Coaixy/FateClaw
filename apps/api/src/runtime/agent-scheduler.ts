import { randomUUID } from 'node:crypto';
import { getRedis } from '#infrastructure/redis';
import { logger } from '#infrastructure/logger';
import { AgentReadyTimeoutError } from '#shared/ipc-errors';

import { GLOBAL_AGENT_CONCURRENCY } from '#modules/system/runtime-policy';
import { AI_CHAT_REQUEST_TIMEOUT_MS } from '#shared/timeout-chain';
import {
  ensureLocalAgentRunning,
  retainLocalAgent,
  releaseLocalAgent,
} from './local-runner.js';
import { capacityChanged, CAPACITY_CHANNEL } from './capacity-signal.js';

export const GLOBAL_AGENT_CONCURRENCY_KEY = 'agent:concurrency:active';
// Keep the existing V2 Redis key so requests stay in the same queue across upgrades.
export const GLOBAL_AGENT_WAIT_QUEUE = 'agent:concurrency:waitq:normal';
const GLOBAL_AGENT_WAIT_HEARTBEAT_KEY = 'agent:concurrency:wait:heartbeat';
const CAPACITY_RECONCILE_MS = 5_000;
const GLOBAL_AGENT_WAITER_HEARTBEAT_STALE_MS = 15_000;

// Enqueue, refresh liveness and try to acquire in one atomic round trip.
// NX preserves the original ordering across wakes and missed notifications.
async function tryAcquireGlobalAgentSlot(requestId: string): Promise<boolean> {
  const now = Date.now();
  const result = await getRedis().eval(
    `
    redis.call('HSET', KEYS[3], ARGV[1], ARGV[2])
    redis.call('ZADD', KEYS[2], 'NX', ARGV[2], ARGV[1])
    redis.call('PEXPIRE', KEYS[3], ARGV[3])
    redis.call('PEXPIRE', KEYS[2], ARGV[3])
    redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, tonumber(ARGV[2]) - tonumber(ARGV[3]))
    if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[4]) then return 0 end
    for i = 1, 10 do
      local head = redis.call('ZRANGE', KEYS[2], 0, 0)[1]
      if not head then return 0 end
      if tonumber(ARGV[2]) - tonumber(redis.call('HGET', KEYS[3], head) or '0') <= tonumber(ARGV[5]) then
        if head ~= ARGV[1] then return 0 end
        redis.call('ZREM', KEYS[2], head)
        redis.call('HDEL', KEYS[3], head)
        redis.call('ZADD', KEYS[1], ARGV[2], head)
        return 1
      end
      redis.call('ZREM', KEYS[2], head)
      redis.call('HDEL', KEYS[3], head)
    end
    return 0`,
    3,
    GLOBAL_AGENT_CONCURRENCY_KEY,
    GLOBAL_AGENT_WAIT_QUEUE,
    GLOBAL_AGENT_WAIT_HEARTBEAT_KEY,
    requestId,
    now,
    AI_CHAT_REQUEST_TIMEOUT_MS,
    GLOBAL_AGENT_CONCURRENCY,
    GLOBAL_AGENT_WAITER_HEARTBEAT_STALE_MS,
  );
  return result === 1;
}

async function acquireGlobalAgentSlot(input: {
  requestId: string;
  deadlineAtMs: number;
  shouldContinue: () => boolean;
  onAcquired?: (slotId: string) => void;
}): Promise<string> {
  const assertActive = () => {
    if (!input.shouldContinue() || Date.now() >= input.deadlineAtMs)
      throw new Error('请求已取消或超时');
  };
  try {
    while (true) {
      const revision = capacityChanged.revision;
      assertActive();
      if (await tryAcquireGlobalAgentSlot(input.requestId)) {
        input.onAcquired?.(input.requestId);
        assertActive();
        return input.requestId;
      }
      await capacityChanged.wait(
        Math.min(
          CAPACITY_RECONCILE_MS,
          Math.max(1, input.deadlineAtMs - Date.now()),
        ),
        revision,
      );
    }
  } catch (err) {
    const redis = getRedis();
    await redis.zrem(GLOBAL_AGENT_WAIT_QUEUE, input.requestId).catch(() => {});
    await redis
      .hdel(GLOBAL_AGENT_WAIT_HEARTBEAT_KEY, input.requestId)
      .catch(() => {});
    throw err;
  }
}

export async function releaseGlobalAgentSlot(
  slotId?: string,
  capacityToken?: string,
): Promise<void> {
  if (!slotId) return;
  try {
    await getRedis().eval(
      `
      if ARGV[3] ~= '' and redis.call('HGET', KEYS[2], 'token') ~= ARGV[3] then return 0 end
      redis.call('ZREM', KEYS[1], ARGV[1])
      local accountKey = redis.call('HGET', KEYS[2], 'accountKey')
      local activeValue = redis.call('HGET', KEYS[2], 'activeValue')
      if accountKey and redis.call('GET', accountKey) == activeValue then redis.call('DEL', accountKey) end
      redis.call('DEL', KEYS[2])
      return redis.call('PUBLISH', ARGV[2], 'available')`,
      2,
      GLOBAL_AGENT_CONCURRENCY_KEY,
      `agent:runtime:owner:${slotId}`,
      slotId,
      CAPACITY_CHANNEL,
      capacityToken ?? '',
    );
  } finally {
    capacityChanged.notify();
  }
}

export async function acquireAgentExecution(input: {
  requestId: string;
  accountId: string;
  deadlineAtMs: number;
  shouldContinue: () => boolean;
  onRuntimeReady: (leaseId: string, capacityToken: string) => boolean;
  beforeGlobal?: () => Promise<void>;
  onAcquired?: (slotId: string) => void;
  onTiming?: (
    stage: 'account_wait' | 'runtime_ready' | 'queue',
    durationMs: number,
  ) => void;
}): Promise<string> {
  const activeKey = `agent:runtime:active:${input.accountId}`;
  const waitKey = `agent:runtime:wait:${input.accountId}`;
  const ownerKey = `agent:runtime:owner:${input.requestId}`;
  const heartbeatKey = `${waitKey}:heartbeat`;
  const capacityToken = randomUUID();
  let stageStartedAt = Date.now();
  const assertActive = () => {
    if (!input.shouldContinue() || Date.now() >= input.deadlineAtMs)
      throw new Error('请求已取消或超时');
  };
  try {
    assertActive();
    while (true) {
      const revision = capacityChanged.revision;
      assertActive();
      const acquired = await getRedis().eval(
        `
        redis.call('HSET', KEYS[4], ARGV[1], ARGV[2])
        redis.call('PEXPIRE', KEYS[4], ARGV[5])
        redis.call('ZADD', KEYS[1], 'NX', ARGV[2], ARGV[1])
        redis.call('PEXPIRE', KEYS[1], ARGV[5])
        for i=1,10 do
          local head = redis.call('ZRANGE', KEYS[1], 0, 0)[1]
          if not head then return 0 end
          if tonumber(ARGV[2])-tonumber(redis.call('HGET', KEYS[4], head) or '0') > tonumber(ARGV[4]) then
            redis.call('ZREM', KEYS[1], head)
            redis.call('HDEL', KEYS[4], head)
          else
            if head ~= ARGV[1] or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
            redis.call('SET', KEYS[2], ARGV[1] .. ':' .. ARGV[6], 'PX', ARGV[3])
            redis.call('HSET', KEYS[3], 'accountKey', KEYS[2], 'activeValue', ARGV[1] .. ':' .. ARGV[6], 'token', ARGV[6])
            redis.call('PEXPIRE', KEYS[3], ARGV[3])
            redis.call('ZREM', KEYS[1], ARGV[1])
            redis.call('HDEL', KEYS[4], ARGV[1])
            return 1
          end
        end
        return 0`,
        4,
        waitKey,
        activeKey,
        ownerKey,
        heartbeatKey,
        input.requestId,
        Date.now(),
        Math.max(1, input.deadlineAtMs - Date.now()),
        GLOBAL_AGENT_WAITER_HEARTBEAT_STALE_MS,
        AI_CHAT_REQUEST_TIMEOUT_MS,
        capacityToken,
      );
      if (acquired === 1) break;
      await capacityChanged.wait(
        Math.min(
          CAPACITY_RECONCILE_MS,
          Math.max(1, input.deadlineAtMs - Date.now()),
        ),
        revision,
      );
    }
    assertActive();
    input.onTiming?.('account_wait', Date.now() - stageStartedAt);
    stageStartedAt = Date.now();
    const startRuntime = () =>
      ensureLocalAgentRunning(input.accountId, {
        deadlineAtMs: input.deadlineAtMs,
        isCancelled: () => !input.shouldContinue(),
      });
    try {
      await startRuntime();
    } catch (error) {
      // No inbox write or model call has happened. The runner waits for the
      // timed-out child to exit before starting its replacement.
      if (!(error instanceof AgentReadyTimeoutError)) throw error;
      assertActive();
      if (input.deadlineAtMs - Date.now() < error.timeoutMs) throw error;
      logger.warn(
        { requestId: input.requestId, timeoutMs: error.timeoutMs },
        'Agent 启动超时，派发前重新启动一次',
      );
      await startRuntime();
    }
    assertActive();
    const leaseId = retainLocalAgent(input.accountId);
    if (!leaseId)
      throw new Error('本地 agent-runtime 未启动或已退出，请稍后重试');
    // An accepted lease is released by the pending request's lifecycle owner.
    if (!input.onRuntimeReady(leaseId, capacityToken)) {
      await releaseLocalAgent(leaseId);
      throw new Error('请求已取消或超时');
    }
    input.onTiming?.('runtime_ready', Date.now() - stageStartedAt);
    stageStartedAt = Date.now();
    await input.beforeGlobal?.();
    assertActive();
    const slot = await acquireGlobalAgentSlot(input);
    input.onTiming?.('queue', Date.now() - stageStartedAt);
    return slot;
  } catch (error) {
    await releaseGlobalAgentSlot(input.requestId, capacityToken).catch(
      () => {},
    );
    throw error;
  } finally {
    await getRedis()
      .zrem(waitKey, input.requestId)
      .catch(() => {});
    await getRedis()
      .hdel(heartbeatKey, input.requestId)
      .catch(() => {});
  }
}

export function resetAgentScheduler(): void {
  capacityChanged.reset();
}

export const stopAgentScheduler = () => capacityChanged.reset();
