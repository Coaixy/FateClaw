/**
 * 运行时状态聚合：为 admin 后台的「运行时状态」面板提供一次性快照。
 *
 * 背景：账号级 agent-runtime 掉线、队列堆积、监听器泄漏此前只能靠翻日志或等
 * 巡检告警被动发现。本模块把分散在各处的运行态（本地子进程、IPC 监听器、
 * pending 请求、Redis 队列深度、runtime 心跳、全局并发闸门）聚合成一个只读
 * 快照，让"系统现在健不健康"可以被主动看见。
 *
 * 注意：本进程内存态（子进程/监听器/pending）只反映当前 API 实例；
 * Redis 侧数据（队列/心跳/并发闸门）是全局的。
 */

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

/** 单条 IPC 队列的深度信息。 */
export interface QueueDepthItem {
  key: string;
  depth: number;
}

/** 运行时状态快照。 */
export interface RuntimeStatusSnapshot {
  performance: ReturnType<typeof getAgentPerformance>;
  /** 快照生成时间（ISO 8601）。 */
  generatedAt: string;
  /** 本实例管理的本地 agent-runtime 子进程。 */
  localAgents: LocalAgentStatusItem[];
  localProcessLimit: number;
  /** 本实例的 IPC 监听器与 pending 请求计数。 */
  ipc: IpcWorkerStatus;
  /** 有存活心跳的 runtime 账号（全局，来自 Redis）。 */
  heartbeatAccounts: string[];
  /** 非空的 inbox/outbox 队列及其深度（全局，来自 Redis）。 */
  queues: QueueDepthItem[];
  /** 全局并发闸门占用情况（全局，来自 Redis）。 */
  concurrency: {
    activeSlots: number;
    waiters: number;
    limit: number;
  };
}

/** 扫描匹配 keyspace（游标分批），返回全部命中 key。 */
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

/**
 * 采集一次完整的运行时状态快照。
 *
 * @returns 聚合后的只读快照。忽略已消失或类型不匹配的队列。
 */
export async function collectRuntimeStatus(): Promise<RuntimeStatusSnapshot> {
  const redis = getRedis();

  // 队列深度：只列非空队列，避免面板被大量空 key 淹没。
  const [inboxKeys, outboxKeys, heartbeatKeys] = await Promise.all([
    scanKeys('ipc:*:inbox'),
    scanKeys('ipc:*:ai-chat:outbox'),
    scanKeys('agent:heartbeat:*'),
  ]);
  const queueKeys = [...new Set([...inboxKeys, ...outboxKeys])];
  const queues: QueueDepthItem[] = [];
  // Bound each round trip even with a large backlog.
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
