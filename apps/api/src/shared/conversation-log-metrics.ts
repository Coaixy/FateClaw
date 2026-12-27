import { logger } from '#infrastructure/logger';

const ESCALATE_THRESHOLD = 10;

let consecutiveFailures = 0;
let totalFailures = 0;
let totalSuccesses = 0;

export function recordConversationLogSuccess(): void {
  totalSuccesses += 1;
  consecutiveFailures = 0;
}

export function recordConversationLogFailure(
  context: { accountId: string; requestId: string | undefined },
  err: unknown,
): void {
  consecutiveFailures += 1;
  totalFailures += 1;

  const payload = {
    ...context,
    err,
    consecutiveFailures,
    totalFailures,
    totalSuccesses,
  };
  if (consecutiveFailures >= ESCALATE_THRESHOLD) {
    logger.error(
      payload,
      `conversation_logs 连续写入失败 ${consecutiveFailures} 次，请检查数据库`,
    );
  } else {
    logger.warn(payload, '存储 conversation log 失败');
  }
}
