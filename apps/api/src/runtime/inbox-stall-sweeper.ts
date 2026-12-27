import {
  claimAiChatResult,
  acknowledgeAiChatResult,
  quarantineAiChatResult,
  processingOutboxKey,
} from './reliable-ai-chat-outbox.js';
import { agentResultQueue } from '@fateclaw/contracts/agent';
import { decodeRuntimeIpc, encodeRuntimeIpc } from './ipc-security.js';
import { InvalidRuntimeIpcError } from '@fateclaw/contracts/runtime-ipc';

import { sendOpsAlert } from '#infrastructure/alerts';
import { acquireRedisWorkerLock, getRedis } from '#infrastructure/redis';
import { logger } from '#infrastructure/logger';
import { processAiChatOutboxPayload } from './ipc-ai-chat-outbox-handler.js';
import {
  releaseGlobalAgentSlot,
  releasePerUserMeteredSlotByRequestId,
} from './ipc-worker.js';
import {
  AI_CHAT_OUTBOX_ORPHAN_MS,
  INBOX_STALL_FAIL_MS,
  INBOX_STALL_WARN_MS,
} from '#shared/timeout-chain';
import {
  InvalidAiChatPayloadError,
  buildAiChatErrorResponsePayload,
  type PendingInboxRequest,
} from './ipc-payloads.js';

const SWEEP_INTERVAL_MS = 60 * 1000;
const WARN_THRESHOLD_MS = INBOX_STALL_WARN_MS;
const FAIL_THRESHOLD_MS = INBOX_STALL_FAIL_MS;
const SWEEP_LOCK_KEY = 'inbox-stall-sweep:worker-lock';
const SWEEP_LOCK_TTL_MS = 55 * 1000;
const INBOX_SCAN_MATCH = 'ipc:*:inbox*';
const AI_CHAT_OUTBOX_SCAN_MATCH = 'ipc:*:ai-chat:outbox';
const SCAN_COUNT = 200;
const MAX_CLEANUP_PER_QUEUE_PER_SWEEP = 200;

const AGENT_HEARTBEAT_KEY_PREFIX = 'agent:heartbeat:';

let timer: NodeJS.Timeout | null = null;
let running = false;

interface StaleInboxPayload {
  executionId?: string;
  type?: unknown;
  requestId?: unknown;
  accountId?: unknown;
  sessionId?: unknown;
  userMessageId?: unknown;
  ownerUserId?: unknown;
  timestamp?: unknown;
}

function isRecoverableAiChatInboxPayload(payload: StaleInboxPayload): boolean {
  return (
    payload.type === 'chat' &&
    typeof payload.requestId === 'string' &&
    payload.requestId.startsWith('aichat-') &&
    typeof payload.accountId === 'string' &&
    typeof payload.sessionId === 'string' &&
    payload.sessionId.trim().length > 0
  );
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
      SCAN_COUNT,
    );
    cursor = nextCursor;
    keys.push(...batch);
  } while (cursor !== '0');
  return keys;
}

function accountIdFromInboxKey(queueKey: string): string | null {
  if (!queueKey.startsWith('ipc:')) return null;
  const body = queueKey.slice('ipc:'.length);
  if (body.endsWith(':inbox:member')) {
    return body.slice(0, -':inbox:member'.length) || null;
  }
  if (body.endsWith(':inbox')) {
    return body.slice(0, -':inbox'.length) || null;
  }
  return null;
}

function accountIdFromAiChatOutboxKey(queueKey: string): string | null {
  if (!queueKey.startsWith('ipc:')) return null;
  const body = queueKey.slice('ipc:'.length);
  if (!body.endsWith(':ai-chat:outbox')) return null;
  return body.slice(0, -':ai-chat:outbox'.length) || null;
}

async function hasAgentHeartbeat(accountId: string): Promise<boolean> {
  const value = await getRedis().get(
    `${AGENT_HEARTBEAT_KEY_PREFIX}${accountId}`,
  );
  return value !== null;
}

async function popIfStillTail(
  queueKey: string,
  expectedRaw: string,
): Promise<boolean> {
  const popped = await getRedis().eval(
    `if redis.call("lindex", KEYS[1], -1) == ARGV[1] then
       redis.call("rpop", KEYS[1])
       return 1
     end
     return 0`,
    1,
    queueKey,
    expectedRaw,
  );
  return popped === 1;
}

async function sweepInboxQueue(queueKey: string): Promise<void> {
  let cleaned = 0;
  while (cleaned < MAX_CLEANUP_PER_QUEUE_PER_SWEEP) {
    const tail = await getRedis().lrange(queueKey, -1, -1);
    if (tail.length === 0) return;
    const raw = tail[0];

    let payload: StaleInboxPayload;
    try {
      const account = accountIdFromInboxKey(queueKey);
      if (!account) return;
      payload = JSON.parse(
        decodeRuntimeIpc(account, queueKey, raw, true),
      ) as StaleInboxPayload;
    } catch {
      if (!(await popIfStillTail(queueKey, raw))) return;
      cleaned += 1;
      continue;
    }

    const timestampMs =
      typeof payload.timestamp === 'string'
        ? Date.parse(payload.timestamp)
        : NaN;
    if (!Number.isFinite(timestampMs)) return;
    const ageMs = Date.now() - timestampMs;
    if (ageMs < WARN_THRESHOLD_MS) return;

    if (ageMs < FAIL_THRESHOLD_MS) {
      logger.warn(
        { queueKey, requestId: payload.requestId, ageMs },
        'AI Chat: inbox 队列消息堆积超过告警阈值，尚未到自动清理阈值',
      );
      const accountId = accountIdFromInboxKey(queueKey);
      if (accountId && !(await hasAgentHeartbeat(accountId))) {
        void sendOpsAlert({
          kind: 'agent_heartbeat_missing',
          title: 'agent-runtime 疑似掉线：inbox 有堆积且心跳缺失',
          detail: `队列 ${queueKey} 最老消息已堆积 ${Math.round(ageMs / 1000)}s，且未检测到 runtime 心跳`,
          context: { queueKey, accountId, ageMs },
        });
      }
      return;
    }

    if (!isRecoverableAiChatInboxPayload(payload)) {
      logger.warn(
        { queueKey, requestId: payload.requestId, ageMs, type: payload.type },
        'AI Chat: inbox 队列消息堆积超过清理阈值，但不是可识别的站内 AI Chat 消息，跳过自动清理',
      );
      void sendOpsAlert({
        kind: 'inbox_stall_unrecoverable',
        title: 'inbox 消息堆积超过清理阈值且无法自动清理',
        detail: `队列 ${queueKey} 队尾消息（type=${String(payload.type)}）已堆积 ${Math.round(ageMs / 60_000)} 分钟`,
        context: { queueKey, requestId: payload.requestId, ageMs },
      });
      return;
    }

    if (typeof payload.executionId === 'string') {
      if (!(await popIfStillTail(queueKey, raw))) return;
      cleaned += 1;
      continue;
    }
    const requestId = payload.requestId as string;
    const accountId = payload.accountId as string;
    const sessionId = payload.sessionId as string;
    const userMessageId =
      typeof payload.userMessageId === 'string'
        ? payload.userMessageId
        : undefined;
    const ownerUserId =
      typeof payload.ownerUserId === 'string' ? payload.ownerUserId : undefined;
    const text = '这条消息处理超时（后台长时间未响应），请重新发送试试。';

    const failure = buildAiChatErrorResponsePayload({
      accountId,
      requestId,
      sessionId,
      userMessageId,
      ownerUserId,
      publicErrorText: text,
      error: `inbox 消息堆积超过 ${Math.round(FAIL_THRESHOLD_MS / 60_000)} 分钟未被消费，判定为处理超时`,
      reasonCode: 'inbox_stall_timeout',
    });
    const moved = await getRedis().eval(
      `
      if redis.call('LINDEX', KEYS[1], -1) ~= ARGV[1] then return 0 end
      redis.call('LPUSH', KEYS[2], ARGV[2])
      redis.call('rpop', KEYS[1])
      return 1
    `,
      2,
      queueKey,
      agentResultQueue(accountId),
      raw,
      encodeRuntimeIpc(
        accountId,
        agentResultQueue(accountId),
        JSON.stringify(failure),
      ),
    );
    if (moved !== 1) return;
    await processAiChatOutboxPayload(
      failure,
      accountId,
      new Map<string, PendingInboxRequest>(),
    ).catch((err) => {
      logger.error(
        { queueKey, requestId, err },
        'AI Chat: inbox 堆积自动清理时标记失败响应也失败了',
      );
    });

    logger.error(
      { queueKey, requestId, sessionId, ageMs },
      'AI Chat: inbox 消息堆积超过清理阈值，已自动标记为超时失败并清理',
    );
    void sendOpsAlert({
      kind: 'inbox_stall_cleanup',
      title: 'inbox 消息堆积超过清理阈值，已自动标记失败',
      detail: `队列 ${queueKey}，requestId=${requestId}，堆积 ${Math.round(ageMs / 60_000)} 分钟`,
      context: { queueKey, requestId, sessionId, ageMs },
    });
    cleaned += 1;
  }

  logger.warn(
    { queueKey, cleaned },
    'AI Chat: inbox 单队列单轮清理达到上限，剩余留待下一轮继续',
  );
}

async function sweepAiChatOutboxQueue(queueKey: string): Promise<void> {
  const accountId = accountIdFromAiChatOutboxKey(queueKey);
  if (!accountId) return;
  for (
    let recovered = 0;
    recovered < MAX_CLEANUP_PER_QUEUE_PER_SWEEP;
    recovered += 1
  ) {
    const processing = await getRedis().lrange(
      processingOutboxKey(queueKey),
      -1,
      -1,
    );
    const tail = processing.length
      ? processing
      : await getRedis().lrange(queueKey, -1, -1);
    if (!tail.length) return;
    let timestamp: number;
    try {
      timestamp = Date.parse(
        JSON.parse(decodeRuntimeIpc(accountId, queueKey, tail[0])).timestamp,
      );
    } catch {
      timestamp = Number.NaN;
    }
    if (
      !processing.length &&
      Number.isFinite(timestamp) &&
      Date.now() - timestamp < AI_CHAT_OUTBOX_ORPHAN_MS
    )
      return;
    const raw = await claimAiChatResult(queueKey);
    if (raw === null) return;
    let payload: unknown;
    try {
      payload = JSON.parse(decodeRuntimeIpc(accountId, queueKey, raw));
    } catch {
      await quarantineAiChatResult(queueKey, raw);
      logger.error({ queueKey }, 'Invalid AI Chat result quarantined');
      continue;
    }
    try {
      await processAiChatOutboxPayload(
        payload,
        accountId,
        new Map<string, PendingInboxRequest>(),
      );
      await acknowledgeAiChatResult(queueKey, raw);
      const requestId = (payload as { requestId?: unknown }).requestId;
      if (typeof requestId === 'string') {
        await releaseGlobalAgentSlot(requestId);
        await releasePerUserMeteredSlotByRequestId(requestId);
      }
    } catch (err) {
      if (
        err instanceof InvalidAiChatPayloadError ||
        err instanceof InvalidRuntimeIpcError
      ) {
        await quarantineAiChatResult(queueKey, raw);
        continue;
      }
      logger.error({ queueKey, err }, 'AI Chat result retained for retry');
      return;
    }
  }
}

export async function runInboxStallSweepOnce(): Promise<void> {
  if (running) {
    logger.debug('inbox 堆积巡检仍在运行，跳过本轮');
    return;
  }

  running = true;
  try {
    const lock = await acquireRedisWorkerLock(
      SWEEP_LOCK_KEY,
      SWEEP_LOCK_TTL_MS,
    );
    if (!lock) {
      logger.debug('inbox 堆积巡检锁已被其他实例持有，跳过本轮');
      return;
    }

    try {
      const inboxKeys = await scanKeys(INBOX_SCAN_MATCH);
      for (const key of inboxKeys) {
        try {
          await sweepInboxQueue(key);
        } catch (err) {
          logger.warn({ key, err }, 'inbox 堆积巡检：单个队列处理失败');
        }
      }
      const outboxKeys = new Set([
        ...(await scanKeys(AI_CHAT_OUTBOX_SCAN_MATCH)),
        ...(await scanKeys(`${AI_CHAT_OUTBOX_SCAN_MATCH}:processing`)).map(
          (key) => key.slice(0, -':processing'.length),
        ),
      ]);
      for (const key of outboxKeys) {
        try {
          await sweepAiChatOutboxQueue(key);
        } catch (err) {
          logger.warn({ key, err }, 'outbox 无主巡检：单个队列处理失败');
        }
      }
    } finally {
      await lock.release();
    }
  } catch (err) {
    logger.warn({ err }, 'inbox 堆积巡检出错');
  } finally {
    running = false;
  }
}

export function startInboxStallSweeper(): void {
  if (timer) {
    logger.warn('inbox 堆积巡检任务已在运行，跳过重复启动');
    return;
  }
  logger.info(
    {
      intervalMs: SWEEP_INTERVAL_MS,
      warnThresholdMs: WARN_THRESHOLD_MS,
      failThresholdMs: FAIL_THRESHOLD_MS,
      outboxOrphanMs: AI_CHAT_OUTBOX_ORPHAN_MS,
    },
    '启动 inbox/outbox 堆积巡检后台任务',
  );
  runInboxStallSweepOnce().catch(() => {});
  timer = setInterval(() => {
    runInboxStallSweepOnce().catch(() => {});
  }, SWEEP_INTERVAL_MS);
  timer.unref();
}

export function stopInboxStallSweeper(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
