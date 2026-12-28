import type { TurnResult, RunSharedTurn } from '@fateclaw/contracts/agent';
import pg from 'pg';
import { DATABASE_URL } from '#infrastructure/config';
import { logger } from '#infrastructure/logger';
import { QUEUE_CHANNEL } from './admit.js';
import { loadTurnHistory } from './context.js';
import { createHost } from './host.js';
import { loadRuntime, TurnRejected } from './gateway.js';
import { deliverTurn } from './deliver.js';
import {
  MAX_ACTIVE_TURNS,
  claimTurn,
  commitResult,
  renewTurn,
  takeResult,
  type SharedTurn,
  type FailureReason,
} from './queue.js';

export async function executeTurn(
  row: SharedTurn,
  run: RunSharedTurn,
  controller = new AbortController(),
) {
  const deadline = new Date(row.deadline_at).getTime() - Date.now();
  if (row.cancel_requested_at || deadline <= 0 || row.first_attempt_at) {
    await commitResult(row, undefined, 'interrupted');
    return;
  }
  const timer = setTimeout(() => controller.abort(), deadline);
  let checking = false;
  const heartbeat = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      if (!(await renewTurn(row))) controller.abort();
    } catch {
      controller.abort();
    } finally {
      checking = false;
    }
  }, 10000);
  const hooks = createHost(row, controller);
  let answer: TurnResult | undefined;
  let reason: FailureReason = 'unavailable';
  try {
    const [llmRuntime, context] = await Promise.all([
      loadRuntime(row),
      loadTurnHistory(row),
    ]);
    row.input.sessionBoardContexts = context.sessionBoardContexts;
    const input = {
      ...row.input,
      ...context,
      llmRuntime,
      requestId: row.request_id,
      executionId: row.execution_id,
      ownerUserId: row.owner_user_id,
      sessionId: row.session_id,
      userMessageId: row.user_message_id!,
      acceptedAtMs: row.created_at.getTime(),
      memoryScope: row.memory_scope ?? undefined,
    };
    controller.signal.throwIfAborted();
    answer = { ...(await run(input, hooks.host)), ...hooks.answeredBy() };
  } catch (error) {
    reason =
      error instanceof TurnRejected
        ? error.reason
        : (hooks.reason() ?? 'unavailable');
    if (!controller.signal.aborted)
      logger.warn(
        {
          requestId: row.request_id,
          reason,
          code: (error as { code?: string }).code,
          errorType: error instanceof Error ? error.name : 'unknown',
          location:
            error instanceof Error
              ? error.stack
                  ?.split('\n')
                  .find((x) => x.includes('/apps/'))
                  ?.split('/apps/')
                  .pop()
                  ?.slice(0, 96)
              : undefined,
        },
        '本轮未取得完整答复',
      );
  } finally {
    clearTimeout(timer);
    clearInterval(heartbeat);
  }
  await hooks.flush();
  await commitResult(row, answer, reason, hooks.metrics);
}

export async function startTurnWorker(
  run: RunSharedTurn,
  connectionString = DATABASE_URL,
) {
  const active = new Map<string, AbortController>();
  const work = new Set<Promise<void>>();
  let stopped = false;
  let listener: pg.Client | undefined;
  let reconnect: NodeJS.Timeout | undefined;
  let pending = false;
  let pump: Promise<void> | undefined;
  function track(job: Promise<void>, row: SharedTurn) {
    const done = job
      .catch((e) => {
        logger.error(
          { requestId: row.request_id, code: e?.code, type: e?.name },
          '处理未完成，等待数据库租约回收',
        );
      })
      .finally(() => {
        work.delete(done);
        active.delete(row.request_id);
        wake();
      });
    work.add(done);
  }
  async function tick() {
    do {
      pending = false;
      while (!stopped && work.size < MAX_ACTIVE_TURNS + 2) {
        const result = await takeResult();
        if (result) {
          track(deliverTurn(result), result);
          continue;
        }
        if (stopped || active.size >= MAX_ACTIVE_TURNS) break;
        const row = await claimTurn();
        if (!row) break;
        const controller = new AbortController();
        active.set(row.request_id, controller);
        track(executeTurn(row, run, controller), row);
      }
    } while (pending && !stopped);
  }
  function wake() {
    if (stopped) return;
    if (pump) {
      pending = true;
      return;
    }
    pump = tick()
      .catch((error) => {
        logger.warn({ code: error?.code }, '暂时无法读取对话队列');
      })
      .finally(() => {
        pump = undefined;
        if (pending) wake();
      });
  }
  async function listen() {
    if (stopped) return;
    const client = new pg.Client({
      connectionString,
      connectionTimeoutMillis: 5000,
    });
    listener = client;
    const lost = () => {
      if (listener !== client || stopped) return;
      listener = undefined;
      void client.end().catch(() => {});
      reconnect = setTimeout(() => void listen(), 3000);
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', ({ payload }) => {
      if (payload?.startsWith('stop:')) active.get(payload.slice(5))?.abort();
      wake();
    });
    try {
      await client.connect();
      await client.query('LISTEN ' + QUEUE_CHANNEL);
    } catch {
      lost();
    }
  }
  await listen();
  const sweep = setInterval(wake, 2500);
  wake();
  return async () => {
    stopped = true;
    clearInterval(sweep);
    clearTimeout(reconnect);
    await listener?.end().catch(() => {});
    await pump;
    await Promise.allSettled([...work]);
  };
}
