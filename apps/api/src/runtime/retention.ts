import { getDbPool } from '#infrastructure/db-pool';
import { TRACE_RETENTION_DAYS } from '#infrastructure/config';
import { logger } from '#infrastructure/logger';

const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

let retentionTimer: NodeJS.Timeout | null = null;

async function runRetentionOnce(): Promise<void> {
  try {
    await getDbPool().query('DELETE FROM chat_shares WHERE expires_at<=NOW()');
    await getDbPool().query(
      `DELETE FROM turn_steps s USING turns t WHERE t.request_id=s.request_id AND t.state='completed' AND s.created_at<now()-make_interval(days=>$1)`,
      [TRACE_RETENTION_DAYS],
    );
  } catch (err) {
    logger.warn({ err }, '清理过期分享和执行步骤失败');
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
