import { getDbPool } from '#infrastructure/db-pool';
import { expireBackgroundAttempts } from '#modules/billing/model-attempts';
import { logger } from '#infrastructure/logger';
import { settleTurnCharge } from '#infrastructure/repositories/model-billing-repository';

const BILLING_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

const BILLING_SWEEP_MIN_AGE_MS = 5 * 60 * 1000;

const BILLING_SWEEP_BATCH = 100;

let sweepTimer: NodeJS.Timeout | null = null;

export async function runBillingSweepOnce() {
  const { rows } = await getDbPool().query(
    `SELECT request_id FROM turn_charges WHERE charge_state='pending'
   AND received_at<clock_timestamp()-$1*interval '1 millisecond' ORDER BY received_at LIMIT $2`,
    [BILLING_SWEEP_MIN_AGE_MS, BILLING_SWEEP_BATCH],
  );
  for (const { request_id } of rows) {
    try {
      await settleTurnCharge(request_id);
    } catch (error) {
      logger.warn(
        { requestId: request_id, code: (error as { code?: string }).code },
        '费用补结算未完成',
      );
    }
  }
}

export function startBillingSweepWorker(): void {
  if (sweepTimer) {
    logger.warn('计费兜底扫描任务已在运行，跳过重复启动');
    return;
  }
  logger.info(
    {
      intervalMs: BILLING_SWEEP_INTERVAL_MS,
      minAgeMs: BILLING_SWEEP_MIN_AGE_MS,
    },
    '启动计费兜底扫描后台任务',
  );
  function tick() {
    void expireBackgroundAttempts().catch(() =>
      logger.warn('后台用量状态暂未同步'),
    );
    void runBillingSweepOnce().catch(() => logger.warn('账单核对未完成'));
  }
  tick();
  sweepTimer = setInterval(tick, BILLING_SWEEP_INTERVAL_MS);
  sweepTimer.unref();
}

export function stopBillingSweepWorker(): void {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}
