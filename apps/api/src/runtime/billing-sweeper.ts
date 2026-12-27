import { getDbPool } from '#infrastructure/db-pool';
import { expireBackgroundAttempts } from '#modules/billing/model-attempts';
import {
  getConversationLogByRequestId,
  listStalePendingReservations,
} from '#infrastructure/db';
import { sendOpsAlert } from '#infrastructure/alerts';
import { logger } from '#infrastructure/logger';
import { recoverStalePendingReservation } from '#modules/billing/plans';
import {
  normalizeRuntimeTokenUsage,
  waiveFailedModelCharge,
  type RuntimeTokenUsageInput,
} from './token-usage.js';

const BILLING_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

const BILLING_SWEEP_MIN_AGE_MS = 5 * 60 * 1000;

const BILLING_SWEEP_LOST_MS = 2 * 60 * 60 * 1000;

const BILLING_SWEEP_BATCH = 100;

let sweepTimer: NodeJS.Timeout | null = null;

function extractUsageFromLog(usage: unknown): {
  promptTokens: number;
  completionTokens: number;
} {
  const normalized = normalizeRuntimeTokenUsage(
    (usage ?? undefined) as RuntimeTokenUsageInput | undefined,
  );
  return {
    promptTokens: normalized.promptTokens,
    completionTokens: normalized.completionTokens,
  };
}

export async function runBillingSweepOnce(): Promise<void> {
  const now = Date.now();
  const staleBeforeIso = new Date(now - BILLING_SWEEP_MIN_AGE_MS).toISOString();
  const lostBeforeMs = now - BILLING_SWEEP_LOST_MS;

  let reservations;
  try {
    reservations = await listStalePendingReservations(
      staleBeforeIso,
      BILLING_SWEEP_BATCH,
    );
  } catch (err) {
    logger.warn({ err }, '计费兜底扫描：查询陈旧预留失败');
    return;
  }

  let settledWithUsage = 0;
  let closedAsLost = 0;
  let skipped = 0;

  for (const reservation of reservations) {
    try {
      const receipt = (
        reservation.metadata as
          { usageReceipt?: { input: number; output: number } } | undefined
      )?.usageReceipt;
      if (
        receipt &&
        Number.isSafeInteger(receipt.input) &&
        Number.isSafeInteger(receipt.output) &&
        receipt.input >= 0 &&
        receipt.output >= 0
      ) {
        await recoverStalePendingReservation({
          requestId: reservation.request_id,
          promptTokens: receipt.input,
          completionTokens: receipt.output,
        });
        settledWithUsage++;
        continue;
      }
      const log = await getConversationLogByRequestId(reservation.request_id);
      if (log) {
        const usage = extractUsageFromLog(
          log.charge_waived ? undefined : log.usage,
        );
        const result = await recoverStalePendingReservation({
          requestId: reservation.request_id,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
        });
        if (result) {
          settledWithUsage++;
          logger.info(
            {
              requestId: reservation.request_id,
              userId: reservation.user_id,
              actualChargeCoins: result.actualChargeCoins,
              promptTokens: usage.promptTokens,
              completionTokens: usage.completionTokens,
            },
            '计费兜底扫描：按对话日志补结算陈旧预留',
          );
        }
        continue;
      }

      const durable = await getDbPool().query(
        'SELECT state,result,engine FROM agent_requests WHERE request_id=$1 LIMIT 1',
        [reservation.request_id],
      );
      if (durable.rowCount) {
        const row = durable.rows[0];
        const result = row?.result as
          | {
              metadata?: { synthetic_terminal?: unknown };
              usage?: RuntimeTokenUsageInput;
              status?: 'success' | 'error';
              publicReasonCode?: string;
            }
          | null
          | undefined;
        const actualUsage = result?.usage;
        const hasKnownUsage =
          actualUsage &&
          ['promptTokens', 'completionTokens', 'totalTokens'].some((key) => {
            const value = actualUsage[key as keyof RuntimeTokenUsageInput];
            return (
              typeof value === 'number' && Number.isFinite(value) && value >= 0
            );
          });
        if (
          result &&
          row?.engine !== 'shared' &&
          ['result_ready', 'completed'].includes(row?.state) &&
          result.metadata?.synthetic_terminal !== true &&
          hasKnownUsage
        ) {
          const usage = extractUsageFromLog(
            waiveFailedModelCharge(result) ? undefined : actualUsage,
          );
          const settled = await recoverStalePendingReservation({
            requestId: reservation.request_id,
            promptTokens: usage.promptTokens,
            completionTokens: usage.completionTokens,
          });
          if (settled) settledWithUsage++;
          continue;
        }
        skipped++;
        continue;
      }

      const createdAtMs = new Date(reservation.created_at).getTime();
      if (Number.isFinite(createdAtMs) && createdAtMs < lostBeforeMs) {
        await recoverStalePendingReservation({
          requestId: reservation.request_id,
          promptTokens: 0,
          completionTokens: 0,
        });
        closedAsLost++;
        logger.warn(
          {
            requestId: reservation.request_id,
            userId: reservation.user_id,
            createdAt: reservation.created_at,
          },
          '计费兜底扫描：无对话日志且超期，按 0 关账收尾悬挂预留',
        );
        continue;
      }

      skipped++;
    } catch (err) {
      logger.warn(
        { requestId: reservation.request_id, err },
        '计费兜底扫描：单条预留兜底结算失败',
      );
    }
  }

  if (settledWithUsage > 0 || closedAsLost > 0) {
    logger.info(
      {
        scanned: reservations.length,
        settledWithUsage,
        closedAsLost,
        skipped,
      },
      '计费兜底扫描完成',
    );
    if (closedAsLost > 0) {
      void sendOpsAlert({
        kind: 'billing_reservation_lost',
        title: '计费兜底扫描发现无法恢复的预留，已按 0 关账',
        detail: `本轮按 0 关账 ${closedAsLost} 条（无对话日志且超过丢失阈值），存在漏收`,
        context: {
          closedAsLost,
          settledWithUsage,
          scanned: reservations.length,
        },
      });
    }
  } else {
    logger.debug(
      { scanned: reservations.length, skipped },
      '计费兜底扫描：本轮无需兜底结算的预留',
    );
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
      lostMs: BILLING_SWEEP_LOST_MS,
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
