import {
  GLOBAL_AGENT_CONCURRENCY_KEY,
  GLOBAL_AGENT_WAIT_QUEUE,
} from '#runtime/agent-scheduler';
import {
  GLOBAL_AGENT_CONCURRENCY,
  getLocalAgentRuntimePolicy,
} from '#modules/system/runtime-policy';
import { getRedis } from '#infrastructure/redis';
import { getAgentPerformance } from '#runtime/agent-performance';
import {
  getLocalAgentRuntimeStatus,
  type LocalAgentStatusItem,
} from '#runtime/local-runner';
import { getIpcWorkerStatus, type IpcWorkerStatus } from '#runtime/ipc-worker';

export interface QueueDepthItem {
  key: string;
  depth: number;
}

export interface RuntimeStatusSnapshot {
  performance: ReturnType<typeof getAgentPerformance>;
  generatedAt: string;
  localAgents: LocalAgentStatusItem[];
  localProcessLimit: number;
  ipc: IpcWorkerStatus;
  heartbeatAccounts: string[];
  queues: QueueDepthItem[];
  concurrency: {
    activeSlots: number;
    waiters: number;
    limit: number;
  };
}

async function scanKeys(match: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor = '0';
  do {
    const [nextCursor, batch] = await getRedis().scan(
      cursor,
      'MATCH',
      match,
      'COUNT',
      200,
    );
    cursor = nextCursor;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

export async function collectRuntimeStatus(): Promise<RuntimeStatusSnapshot> {
  const redis = getRedis();

  const [inboxKeys, outboxKeys, heartbeatKeys] = await Promise.all([
    scanKeys('ipc:*:inbox'),
    scanKeys('ipc:*:ai-chat:outbox'),
    scanKeys('agent:heartbeat:*'),
  ]);
  const queueKeys = [...new Set([...inboxKeys, ...outboxKeys])];
  const queues: QueueDepthItem[] = [];
  for (let start = 0; start < queueKeys.length; start += 100) {
    const keys = queueKeys.slice(start, start + 100);
    const batch = redis.pipeline();
    for (const key of keys) batch.llen(key);
    const results = await batch.exec();
    results?.forEach(([error, depth], index) => {
      if (!error && typeof depth === 'number' && depth > 0)
        queues.push({ key: keys[index], depth });
    });
  }
  queues.sort((a, b) => b.depth - a.depth);

  const heartbeatAccounts = heartbeatKeys
    .map((key) => key.slice('agent:heartbeat:'.length))
    .sort();

  const [activeSlots, waiters] = await Promise.all([
    redis.zcard(GLOBAL_AGENT_CONCURRENCY_KEY).catch(() => 0),
    redis.zcard(GLOBAL_AGENT_WAIT_QUEUE).catch(() => 0),
  ]);

  return {
    performance: getAgentPerformance(),
    generatedAt: new Date().toISOString(),
    localAgents: getLocalAgentRuntimeStatus(),
    localProcessLimit: getLocalAgentRuntimePolicy().maxProcesses,
    ipc: getIpcWorkerStatus(),
    heartbeatAccounts,
    queues,
    concurrency: { activeSlots, waiters, limit: GLOBAL_AGENT_CONCURRENCY },
  };
}
