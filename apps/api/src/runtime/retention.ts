import { getDbPool } from '#infrastructure/db-pool';
import { TRACE_RETENTION_DAYS } from '#infrastructure/config';
import { purgeExpiredTraceEvents } from '#infrastructure/db';
import { logger } from '#infrastructure/logger';

const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

let retentionTimer: NodeJS.Timeout | null = null;

async function runRetentionOnce(): Promise<void> {
  try {
    await getDbPool().query('DELETE FROM chat_shares WHERE expires_at<=NOW()');
    const purgedRows = await purgeExpiredTraceEvents(TRACE_RETENTION_DAYS);
    if (purgedRows > 0) {
      logger.info(
        { purgedRows, retentionDays: TRACE_RETENTION_DAYS },
        '已清理过期 trace_events',
      );
    } else {
      logger.debug(
        { retentionDays: TRACE_RETENTION_DAYS },
        'trace_events 清理任务无需处理的行',
      );
    }
  } catch (err) {
    logger.warn({ err }, 'trace_events 清理任务出错');
  }
}

export function startRetentionWorker(): void {
  if (retentionTimer) {
    logger.warn('保留策略任务已在运行，跳过重复启动');
    return;
  }
  logger.info(
    { retentionDays: TRACE_RETENTION_DAYS, intervalMs: RETENTION_INTERVAL_MS },
    '启动保留策略后台任务',
  );
  runRetentionOnce().catch(() => {});
  retentionTimer = setInterval(() => {
    runRetentionOnce().catch(() => {});
  }, RETENTION_INTERVAL_MS);
  retentionTimer.unref();
}

export function stopRetentionWorker(): void {
  if (retentionTimer) {
    clearInterval(retentionTimer);
    retentionTimer = null;
  }
}
