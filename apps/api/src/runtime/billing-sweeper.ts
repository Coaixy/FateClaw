import { getDbPool } from '#infrastructure/db-pool';
import { expireBackgroundAttempts } from '#modules/billing/model-attempts';
// New turns settle from an immutable delivery receipt. The log fallback is
// only for pre-receipt records retained across migration.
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

/** 扫描运行间隔：每 10 分钟一次。 */
const BILLING_SWEEP_INTERVAL_MS = 10 * 60 * 1000;

/**
 * 最小处理年龄：只碰创建超过此时长的预留。
 * 正常结算在响应到达后毫秒级完成，留足缓冲避免与在途/刚完成的请求抢结算（虽幂等但减少无谓写）。
 */
const BILLING_SWEEP_MIN_AGE_MS = 5 * 60 * 1000;

/**
 * 丢失阈值：无对话日志且创建超过此时长的预留视为彻底丢失（usage 不可恢复），按 0 关账。
 * 取值远大于 AI_CHAT_REQUEST_TIMEOUT_MS（默认 30 分钟），确保不会把仍在途的请求误判为丢失。
 */
const BILLING_SWEEP_LOST_MS = 2 * 60 * 60 * 1000;

/** 单批处理上限。 */
const BILLING_SWEEP_BATCH = 100;

let sweepTimer: NodeJS.Timeout | null = null;

/**
 * 从对话日志安全提取 Token 用量。
 *
 * @param usage conversation_logs.usage（jsonb，已解析为对象或 null）。
 * @returns 归一化后的真实用量；无日志或字段缺失时各项为 0。
 */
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

/**
 * 跑一轮兜底扫描。错误逐条吞掉，单条失败不影响其余预留。
 */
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
        // 保留真实模型用量，系统报错的请求以零计费用量关账。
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

      // A durable execution without final usage may still report late. Zero-closing
      // its reservation would make actual consumption impossible to settle later.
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
        // 无对话日志且超过丢失阈值 → usage 不可恢复，按 0 关账收尾。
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
    // 按 0 关账 = 真实消耗的 token 永久漏收，属于需要人工关注的异常（可能意味着
    // conversation_logs 落库链路出了问题），升级为运维告警。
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

/**
 * 启动计费兜底扫描后台任务。
 * - 启动时立即跑一次（覆盖"进程重启遗留 pending 预留"的场景）
 * - 之后每 10 分钟跑一次
 */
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

/** 停止计费兜底扫描任务，用于测试或优雅关闭。 */
export function stopBillingSweepWorker(): void {
  if (sweepTimer) {
    clearInterval(sweepTimer);
    sweepTimer = null;
  }
}
