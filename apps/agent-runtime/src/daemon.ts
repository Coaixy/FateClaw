import { setTimeout as sleep } from 'node:timers/promises';
import { closeAgentDb } from './agent-db.js';

import { initContext } from './context.js';
import {
  deliverDurableResult,
  replayDurableResults,
} from './durable-execution.js';
import {
  cleanupExpiredPendingCancelRequests,
  drainCancelRequests,
} from './inbox-cancellation.js';
import { createInboxConsumer } from './inbox-consumer.js';
import {
  buildFatalOutboxResponse,
  processInboxMessage,
  pushEncryptedOutbox,
  type InboxRequestState,
} from './inbox-request.js';
import { log } from './io.js';
import {
  connectRedis,
  disconnectRedis,
  getBlockingRedis,
  getRedis,
} from './redis.js';

const ACCOUNT_CONCURRENCY = 1;

const HEARTBEAT_INTERVAL_MS = 10_000;
const HEARTBEAT_TTL_MS = 30_000;
const SHUTDOWN_DRAIN_MS = 30_000;

async function cleanup(): Promise<void> {
  log('正在关闭连接...');
  await closeAgentDb();
  await disconnectRedis();
}

async function loop(): Promise<void> {
  const ctx = initContext();
  await connectRedis();
  process.stdout.write('__FATECLAW_AGENT_READY__\n');
  const redis = getRedis();
  const inboxRedis = getBlockingRedis();
  let replayInFlight = false;
  const replay = async () => {
    if (replayInFlight) return;
    replayInFlight = true;
    try {
      await replayDurableResults(ctx.accountId, pushEncryptedOutbox);
    } catch {
      log('Result spool replay failed; retained for next attempt');
    } finally {
      replayInFlight = false;
    }
  };
  void replay();
  const replayTimer = setInterval(() => {
    void replay();
  }, 10_000);
  replayTimer.unref();

  const ACCOUNT_CONCURRENCY = 1;

  const heartbeatKey = `agent:heartbeat:${ctx.accountId}`;
  const writeHeartbeat = () => {
    void redis
      .set(heartbeatKey, String(Date.now()), 'PX', HEARTBEAT_TTL_MS)
      .catch(() => {});
  };
  writeHeartbeat();
  const heartbeatTimer = setInterval(writeHeartbeat, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  let shuttingDown = false;
  const requests: InboxRequestState = {
    activeSessions: new Map(),
    pendingCancelRequests: new Map(),
    activeRequests: new Map(),
  };
  const inbox = createInboxConsumer({
    accountId: ctx.accountId,
    concurrency: ACCOUNT_CONCURRENCY,
    pop: (queue, timeout) => inboxRedis.brpop(queue, timeout),
    requeue: (queue, encrypted) => redis.lpush(queue, encrypted),
    processMessage: (raw) => processInboxMessage(ctx.accountId, raw, requests),
  });

  let fatalErrorHandled = false;
  const handleFatalProcessError = (
    kind: 'uncaughtException' | 'unhandledRejection',
    error: unknown,
  ): void => {
    if (fatalErrorHandled) return;
    fatalErrorHandled = true;

    const detail =
      error instanceof Error ? error.stack || error.message : String(error);
    log(
      `${kind === 'uncaughtException' ? '未捕获异常' : '未处理的 Promise rejection'}，进程即将退出并尝试通知在途请求: ${detail}`,
    );

    const notifyActiveRequests = async () => {
      for (const [requestId, { request, scope }] of requests.activeRequests) {
        try {
          const errorResponse = buildFatalOutboxResponse(
            kind,
            detail,
            request,
            scope,
          );
          await deliverDurableResult(
            request,
            errorResponse,
            pushEncryptedOutbox,
          );
        } catch (pushError) {
          log(
            `崩溃兜底推送失败 requestId=${requestId}: ${pushError instanceof Error ? pushError.message : String(pushError)}`,
          );
        }
      }
    };

    void Promise.race([notifyActiveRequests(), sleep(5_000)]).finally(() => {
      process.exit(1);
    });
  };

  process.on('uncaughtException', (err) => {
    handleFatalProcessError('uncaughtException', err);
  });
  process.on('unhandledRejection', (reason) => {
    handleFatalProcessError('unhandledRejection', reason);
  });

  const onExit = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log(
      `收到 ${signal}，等待 in-flight 请求完成（最多 ${SHUTDOWN_DRAIN_MS}ms）...`,
    );
    await inbox.stopAndDrain(SHUTDOWN_DRAIN_MS);
    clearInterval(heartbeatTimer);
    clearInterval(replayTimer);
    await redis.del(heartbeatKey).catch(() => {});
    try {
      await cleanup();
    } catch (err) {
      log(`cleanup 失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => {
    void onExit('SIGINT');
  });
  process.once('SIGTERM', () => {
    void onExit('SIGTERM');
  });

  const cancelDrainLoop = (async () => {
    while (!shuttingDown) {
      try {
        await drainCancelRequests(
          ctx.accountId,
          requests.activeSessions,
          requests.pendingCancelRequests,
          redis,
        );
        cleanupExpiredPendingCancelRequests(requests.pendingCancelRequests);
      } catch (error) {
        log(
          `cancel drain 循环出错，将继续重试: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      await sleep(250);
    }
  })();

  log(
    `常驻 agent 已启动，账号 ${ctx.accountId}，通过 Redis BRPOP 监听，并发=${ACCOUNT_CONCURRENCY}`,
  );

  await inbox.run();
  await cancelDrainLoop.catch((error) => {
    log(
      `cancel drain 循环退出: ${error instanceof Error ? error.message : String(error)}`,
    );
  });
}

if (process.env.NODE_ENV !== 'test') {
  loop().catch((error) => {
    log(
      `常驻 agent 致命错误: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(1);
  });
}
