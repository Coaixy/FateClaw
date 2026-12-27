import { submitAiChatRequest } from './ai-chat-dispatch.js';
import { releasePerUserMeteredSlotByRequestId } from './metered-request-slots.js';
import { releaseLocalAgentLeaseForPending } from './request-agent-lease.js';
export { releasePerUserMeteredSlotByRequestId } from './metered-request-slots.js';
import { decodeRuntimeIpc, encodeRuntimeIpc } from './ipc-security.js';
import { InvalidRuntimeIpcError } from '@fateclaw/contracts/runtime-ipc';
import { paipanRequestQueue } from '@fateclaw/contracts/agent/paipan';
import { processPaipanToolPayload } from './paipan-tool-handler.js';
import { visualizationRequestQueue } from '@fateclaw/contracts/agent/visualization';
import { processVisualizationToolPayload } from './visualization-tool-handler.js';
import { memoryRequestQueue } from '@fateclaw/contracts/agent/memory';
import { processMemoryToolPayload } from './memory-tool-handler.js';
import {
  releaseGlobalAgentSlot,
  resetAgentScheduler,
} from './agent-scheduler.js';
export { releaseGlobalAgentSlot } from './agent-scheduler.js';
import type { AiChatSubmission } from './request-types.js';
import {
  claimAiChatResult,
  acknowledgeAiChatResult,
  quarantineAiChatResult,
} from './reliable-ai-chat-outbox.js';

import { Redis } from 'ioredis';

import { agentResultQueue } from '@fateclaw/contracts/agent';
import { processAiChatOutboxPayload } from './ipc-ai-chat-outbox-handler.js';

const IPC_LISTENER_RESTART_INITIAL_MS = 1_000;
const IPC_LISTENER_RESTART_MAX_MS = 30_000;
const IPC_LISTENER_STABLE_MS = 60_000;
import {
  InvalidAiChatPayloadError,
  buildAiChatErrorResponsePayload,
  type CancelInboxRequestPayload,
  InboxRequestResult,
  PendingInboxRequest,
} from './ipc-payloads.js';
import {
  releaseSessionProcessingLock,
  sessionProcessingLockKey,
} from './session-processing-lock.js';
import { logger } from '#infrastructure/logger';
import { getRedis } from '#infrastructure/redis';
import {
  onLocalAgentProcessExit,
  type LocalAgentProcessExitInfo,
} from './local-runner.js';
import { requestAgentCancellation } from '#infrastructure/repositories/agent-requests-repository';
export type { InboxRequestResult } from './ipc-payloads.js';

let ipcWorkerRunning = false;
const pendingAiChatRequests = new Map<string, PendingInboxRequest>();
const accountListeners = new Map<
  string,
  { running: boolean; redis: Redis; aiRedis: Redis; memoryRedis: Redis }
>();
const desiredAccountListeners = new Set<string>();
const listenerSupervisors = new Map<string, { running: boolean }>();
const ACCOUNT_LISTENER_IDLE_TTL_MS = 10 * 60 * 1000;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function releaseGlobalAgentSlotForPayload(
  payload: unknown,
): Promise<void> {
  if (!payload || typeof payload !== 'object') return;
  const type = (payload as { type?: unknown }).type;
  if (type !== 'response') return;
  const requestId = (payload as { requestId?: unknown }).requestId;
  if (typeof requestId !== 'string') return;
  const pending = pendingAiChatRequests.get(requestId);
  await releaseGlobalAgentSlot(pending?.concurrencySlotId ?? requestId);
  await releasePerUserMeteredSlotByRequestId(requestId);
}

function buildAiChatCancelPayload(input: {
  requestId: string;
  accountId: string;
  sessionId: string;
  reason?: string;
}): string {
  const payload: CancelInboxRequestPayload = {
    type: 'cancel',
    requestId: input.requestId,
    accountId: input.accountId,
    sessionId: input.sessionId,
    reason: input.reason,
    timestamp: new Date().toISOString(),
  };
  return JSON.stringify(payload);
}

export async function cancelAiChatSessionRequest(
  sessionId: string,
  accountId?: string,
  reason = 'user_stop',
): Promise<boolean> {
  const processingKey = sessionProcessingLockKey(sessionId);
  const requestId = await getRedis().get(processingKey);
  if (!requestId) {
    return false;
  }

  const pending = pendingAiChatRequests.get(requestId);
  if (!pending?.sessionId || pending.sessionId !== sessionId) {
    if (pending) {
      return false;
    }
  }
  const runtimeAccountId = pending?.accountId ?? accountId;
  if (!runtimeAccountId) {
    return false;
  }

  await requestAgentCancellation(requestId);
  if (pending) {
    clearTimeout(pending.timeout);
    pendingAiChatRequests.delete(requestId);
  }
  await releaseSessionProcessingLock(sessionId, requestId);
  await releaseGlobalAgentSlot(pending?.concurrencySlotId ?? requestId);
  await releasePerUserMeteredSlotByRequestId(requestId);
  await releaseLocalAgentLeaseForPending(pending, {
    accountId: runtimeAccountId,
    requestId,
    reason: 'cancel',
  });
  await getRedis().lpush(
    `ipc:${runtimeAccountId}:cancel`,
    encodeRuntimeIpc(
      runtimeAccountId,
      `ipc:${runtimeAccountId}:cancel`,
      buildAiChatCancelPayload({
        requestId,
        accountId: runtimeAccountId,
        sessionId,
        reason,
      }),
      60_000,
    ),
  );
  pending?.resolve({
    requestId,
    status: 'error',
    text: '',
    error: 'cancelled',
    publicErrorText: '',
    publicReasonCode: reason,
    metadata: {
      kind: 'cancelled',
      turn_complete: false,
    },
  });
  logger.info(
    { accountId: runtimeAccountId, requestId, sessionId, reason },
    'AI Chat 请求已标记取消',
  );
  return true;
}

function hasPendingRequestsForAccount(accountId: string): boolean {
  for (const pending of pendingAiChatRequests.values()) {
    if (pending.accountId === accountId) return true;
  }
  return false;
}

async function listenForAccount(accountId: string): Promise<void> {
  const redis = getRedis().duplicate();
  const aiRedis = getRedis().duplicate();
  const memoryRedis = getRedis().duplicate();
  for (const client of [redis, aiRedis, memoryRedis]) {
    client.on('error', (err) => {
      logger.warn(
        {
          accountId,
          err: { type: err.name, message: err.message, stack: err.stack },
        },
        'Redis IPC 连接异常',
      );
    });
  }
  const listener = { running: true, redis, aiRedis, memoryRedis };
  accountListeners.set(accountId, listener);
  let lastActivityAtMs = Date.now();

  logger.info({ accountId }, '启动 Redis IPC 监听');

  try {
    await Promise.all([
      redis.connect(),
      aiRedis.connect(),
      memoryRedis.connect(),
    ]);
    const outbox = agentResultQueue(accountId);
    const charts = paipanRequestQueue(accountId);
    const visualizations = visualizationRequestQueue(accountId);
    const consume = async (aiChat: boolean) => {
      while (listener.running) {
        let result: [string, string] | null;
        if (aiChat) {
          const raw = await claimAiChatResult(outbox, aiRedis);
          result = raw === null ? null : [outbox, raw];
        } else {
          result = await redis.brpop(charts, visualizations, 1);
        }
        if (!result) {
          if (
            Date.now() - lastActivityAtMs > ACCOUNT_LISTENER_IDLE_TTL_MS &&
            !hasPendingRequestsForAccount(accountId)
          ) {
            desiredAccountListeners.delete(accountId);
            listener.running = false;
            logger.info(
              { accountId, idleTtlMs: ACCOUNT_LISTENER_IDLE_TTL_MS },
              'Redis IPC 监听空闲超时，自动回收',
            );
          }
          continue;
        }
        lastActivityAtMs = Date.now();

        const [queue, raw] = result;

        try {
          const payload = JSON.parse(
            decodeRuntimeIpc(accountId, queue, raw),
          ) as unknown;
          if (queue === charts) {
            await processPaipanToolPayload(payload, accountId);
          } else if (queue === visualizations) {
            await processVisualizationToolPayload(payload, accountId);
          } else if (queue === outbox) {
            await processAiChatOutboxPayload(
              payload,
              accountId,
              pendingAiChatRequests,
            );
            await acknowledgeAiChatResult(queue, raw);
            await releaseGlobalAgentSlotForPayload(payload).catch((err) => {
              logger.warn({ accountId, queue, err }, '释放 agent 并发槽位失败');
            });
          }
        } catch (error) {
          logger.error(
            { accountId, queue, err: error },
            '处理 Redis IPC 消息失败',
          );
          if (queue !== outbox) continue;
          if (
            error instanceof SyntaxError ||
            error instanceof InvalidRuntimeIpcError ||
            error instanceof InvalidAiChatPayloadError
          )
            await quarantineAiChatResult(queue, raw);
          await delay(1000);
        }
      }
    };
    const consumeMemory = async () => {
      const queue = memoryRequestQueue(accountId);
      while (listener.running) {
        const result = await memoryRedis.brpop(queue, 1);
        if (!result) continue;
        lastActivityAtMs = Date.now();
        try {
          await processMemoryToolPayload(
            JSON.parse(decodeRuntimeIpc(accountId, queue, result[1])),
            accountId,
          );
        } catch (error) {
          logger.error(
            { accountId, queue, err: error },
            '处理记忆 IPC 请求失败',
          );
        }
      }
    };
    await Promise.all([consume(false), consume(true), consumeMemory()]);
  } finally {
    listener.running = false;
    memoryRedis.disconnect();
    aiRedis.disconnect();
    redis.disconnect();
    if (accountListeners.get(accountId) === listener)
      accountListeners.delete(accountId);
    logger.info({ accountId }, 'Redis IPC 监听已停止');
  }
}

function startAccountListenerSupervisor(accountId: string): void {
  if (listenerSupervisors.has(accountId)) {
    logger.debug({ accountId }, 'Redis IPC 监听 supervisor 已存在，跳过');
    return;
  }
  const supervisor = { running: true };
  listenerSupervisors.set(accountId, supervisor);
  void (async () => {
    let failures = 0;
    try {
      while (supervisor.running && desiredAccountListeners.has(accountId)) {
        const startedAt = Date.now();
        try {
          await listenForAccount(accountId);
          if (!desiredAccountListeners.has(accountId)) {
            break;
          }
          logger.warn({ accountId }, 'Redis IPC 监听意外停止，准备重启');
        } catch (err) {
          if (!desiredAccountListeners.has(accountId)) {
            break;
          }
          logger.error(
            { accountId, err, retry: failures + 1 },
            'Redis IPC 监听异常退出，准备重启',
          );
        }
        if (Date.now() - startedAt >= IPC_LISTENER_STABLE_MS) {
          failures = 0;
        } else {
          failures += 1;
        }
        const backoffMs = Math.min(
          IPC_LISTENER_RESTART_MAX_MS,
          IPC_LISTENER_RESTART_INITIAL_MS * 2 ** Math.max(0, failures - 1),
        );
        await delay(backoffMs);
      }
    } finally {
      listenerSupervisors.delete(accountId);
    }
  })();
}

function describeLocalAgentExitInfo(info: LocalAgentProcessExitInfo): string {
  if (info.reason === 'error') {
    return `子进程触发 error 事件：${info.error?.message ?? String(info.error)}`;
  }
  const looksLikeOom = info.signal === 'SIGKILL' || info.code === 137;
  const base = `进程退出，code=${info.code ?? 'null'}，signal=${info.signal ?? 'null'}`;
  return looksLikeOom
    ? `${base}（code=137 或 SIGKILL 通常意味着被系统 OOM-Killer 强制终止，建议排查内存占用）`
    : base;
}

async function failInFlightAiChatRequestsForAccount(
  accountId: string,
  info: LocalAgentProcessExitInfo,
): Promise<void> {
  const affected = [...pendingAiChatRequests.entries()].filter(
    ([, pending]) =>
      pending.accountId === accountId && Boolean(pending.localAgentLeaseId),
  );
  if (affected.length === 0) return;

  const detail = describeLocalAgentExitInfo(info);
  logger.warn(
    {
      accountId,
      requestIds: affected.map(([requestId]) => requestId),
      detail,
    },
    'AI Chat: 本地 agent-runtime 进程异常退出，批量标记在途请求为失败',
  );

  for (const [requestId, pending] of affected) {
    const publicErrorText =
      '处理这次请求的后台进程意外退出（可能是资源不足或内部错误），本轮回复未完成，请重新发送试试。';
    await processAiChatOutboxPayload(
      buildAiChatErrorResponsePayload({
        accountId,
        requestId,
        sessionId: pending.sessionId,
        userMessageId: pending.userMessageId,
        ownerUserId: pending.ownerUserId,
        publicErrorText,
        error: `本地 agent-runtime 进程异常退出：${detail}`,
        reasonCode: 'agent_process_exited',
        syntheticTerminal: true,
      }),
      accountId,
      pendingAiChatRequests,
    ).catch((err) => {
      logger.error(
        { accountId, requestId, err },
        'AI Chat: 进程崩溃后标记失败响应也失败了',
      );
    });
  }
}

export function startIpcWorker(): void {
  if (ipcWorkerRunning) {
    logger.debug('IPC 工作线程已在运行，跳过重复启动');
    return;
  }

  onLocalAgentProcessExit((accountId, info) => {
    void failInFlightAiChatRequestsForAccount(accountId, info).catch((err) => {
      logger.error(
        { accountId, err },
        'AI Chat: 处理本地 agent-runtime 崩溃通知失败',
      );
    });
  });

  ipcWorkerRunning = true;
  logger.info('Redis IPC 工作线程已启动');
}

export function addAccountListener(accountId: string): void {
  desiredAccountListeners.add(accountId);
  startAccountListenerSupervisor(accountId);
}

export function removeAccountListener(accountId: string): void {
  desiredAccountListeners.delete(accountId);
  const supervisor = listenerSupervisors.get(accountId);
  if (supervisor) {
    supervisor.running = false;
  }
  const listener = accountListeners.get(accountId);
  if (listener) {
    listener.running = false;
    logger.info({ accountId }, '正在停止 Redis IPC 监听');
  }
}

export interface IpcWorkerStatus {
  listenerAccounts: string[];
  pendingAiChatCount: number;
}

export function getIpcWorkerStatus(): IpcWorkerStatus {
  return {
    listenerAccounts: [...accountListeners.keys()],
    pendingAiChatCount: pendingAiChatRequests.size,
  };
}

export function _resetIpcWorkerForTests(): void {
  resetAgentScheduler();
  for (const pending of pendingAiChatRequests.values()) {
    clearTimeout(pending.timeout);
  }
  pendingAiChatRequests.clear();
  for (const listener of accountListeners.values()) {
    listener.running = false;
    listener.redis.disconnect();
    listener.aiRedis.disconnect();
    listener.memoryRedis.disconnect();
  }
  accountListeners.clear();
  desiredAccountListeners.clear();
  for (const supervisor of listenerSupervisors.values()) {
    supervisor.running = false;
  }
  listenerSupervisors.clear();
  ipcWorkerRunning = false;
}

export function getPendingAiChatRequests(): Map<string, PendingInboxRequest> {
  return pendingAiChatRequests;
}

export function submitAiChatInboxRequest(
  input: AiChatSubmission,
): Promise<InboxRequestResult> {
  return submitAiChatRequest(input, pendingAiChatRequests, addAccountListener);
}

export type { AiChatSubmission } from './request-types.js';

export const __getPendingAiChatRequestsForTests = getPendingAiChatRequests;
