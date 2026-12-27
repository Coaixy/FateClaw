import { insertBillingRequestReservation } from '#infrastructure/repositories/model-billing-repository';
import {
  getBillingRequestReservationByRequestId,
  getMonthlyModelChargeCoins,
  getMonthlyModelChargeCoinsByUserIds,
  reserveUserBalanceCoins,
  settleUserModelChargeCoins,
} from '#infrastructure/db';
import {
  getMonthlyTokenUsage,
  getMonthlyTokenUsageByUserIds,
} from '#infrastructure/daily-usage';
import { logger } from '#infrastructure/logger';
import type { LlmRuntimeSnapshot } from '#runtime/ipc-payloads';
import { roundCoinsToCents } from '#shared/balance-coins';
import {
  getRequestWalletSnapshot,
  type WalletBalanceSummary,
} from './wallet.js';

export interface BillingReservation {
  userId: string;
  requestId: string;
  reservedCoins: 0;
  modelConfigId: string;
  yearMonth: string;
}

export interface MonthlyMeteredBillingSummary {
  usedTokens: number;
  chargedCoins: number;
}

/** 实际结算金额和原始计量金额。 */
export interface BillingSettlementSummary {
  actualChargeCoins: number;
  rawChargeCoins: number;
  missingReservation?: boolean;
}

const TOKEN_PRICE_DENOMINATOR = 1_000_000;
export const BILLING_ARREARS_MESSAGE = '积分已欠费，请补充积分后继续使用';
export const BILLING_PRICE_MISCONFIGURED_MESSAGE =
  '模型计费未正确配置，请联系管理员';

/** 从预留 metadata 中安全读取数值字段；非有限数回退 0。 */
function numberFromMetaOr0(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function currentYearMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function calculateTokenCostCoins(input: {
  promptTokens: number;
  completionTokens: number;
  inputTokenPricePerMillionCoins: number;
  outputTokenPricePerMillionCoins: number;
}): number {
  const inputCost =
    (input.promptTokens * input.inputTokenPricePerMillionCoins) /
    TOKEN_PRICE_DENOMINATOR;
  const outputCost =
    (input.completionTokens * input.outputTokenPricePerMillionCoins) /
    TOKEN_PRICE_DENOMINATOR;
  return roundCoinsToCents(inputCost + outputCost);
}

export async function reserveBillingForRequest(input: {
  maxChargeCoins?: number;
  userId: string;
  requestId: string;
  runtime: LlmRuntimeSnapshot;
  wallet?: WalletBalanceSummary;
  client?: import('pg').PoolClient;
}): Promise<BillingReservation | null> {
  if (input.runtime.billingMode !== 'metered') {
    return null;
  }
  const wallet =
    input.wallet ?? (await getRequestWalletSnapshot(input.userId)).wallet;
  if (wallet.inArrears) {
    throw new Error(BILLING_ARREARS_MESSAGE);
  }

  // metered 官方模型必须有正价。否则计费流程照常跑、结算成本却恒为 0（免费白嫖）。
  // 输入/输出价格只要其一 ≤0 就告警留痕（疑似漏配某档价格）；
  // 两者都 ≤0 则视为彻底误配，直接拒绝起请求，避免静默漏收。
  // BYOK（source==='custom'）自带 key、结算本就为 0，不要求平台价，跳过本校验。
  const inputPrice = input.runtime.inputTokenPricePerMillionCoins ?? 0;
  const outputPrice = input.runtime.outputTokenPricePerMillionCoins ?? 0;
  if (input.runtime.source !== 'custom') {
    if (inputPrice <= 0 || outputPrice <= 0) {
      logger.warn(
        {
          userId: input.userId,
          modelConfigId: input.runtime.modelConfigId,
          model: input.runtime.model,
          inputPrice,
          outputPrice,
        },
        'metered 模型存在 ≤0 价格，疑似计费配置缺失',
      );
    }
    if (inputPrice <= 0 && outputPrice <= 0) {
      throw new Error(BILLING_PRICE_MISCONFIGURED_MESSAGE);
    }
  }

  const yearMonth = currentYearMonth();
  const registration = {
    userId: input.userId,
    amountCoins: 0,
    requestId: input.requestId,
    yearMonth,
    modelConfigId: input.runtime.modelConfigId,
    note: '模型请求开始，登记待结算 Token 费用',
    metadata: {
      ...(input.maxChargeCoins !== undefined
        ? { maxChargeCoins: input.maxChargeCoins }
        : {}),
      source: input.runtime.source,
      billingMode: input.runtime.billingMode,
      modelConfigId: input.runtime.modelConfigId,
      model: input.runtime.model,
      // 记录"当时价格"：sweeper 兜底结算陈旧预留时按下单时价重算，
      // 避免管理员事后改价导致补结算金额与用户实际请求时不一致。
      inputTokenPricePerMillionCoins: inputPrice,
      outputTokenPricePerMillionCoins: outputPrice,
      wallet,
    },
  };
  if (input.client)
    await insertBillingRequestReservation(input.client, {
      ...registration,
      reservedCoins: 0,
      holdState: 'none',
    });
  else await reserveUserBalanceCoins(registration);

  return {
    userId: input.userId,
    requestId: input.requestId,
    reservedCoins: 0,
    modelConfigId: input.runtime.modelConfigId,
    yearMonth,
  };
}

/**
 * 按模型 Token 用量完成计费结算，返回原始费用和积分实扣明细。
 */
export async function settleBillingReservationDetailed(input: {
  requestId: string;
  runtime?: LlmRuntimeSnapshot | null;
  promptTokens: number;
  completionTokens: number;
}): Promise<BillingSettlementSummary> {
  // BYOK（自配模型，source==='custom'）用的是卦师自己的 API Key，平台不再按 token 计费，
  // 实现"使用权 / 余额"解耦：买了使用权即可自带 key 免费跑，余额只用于平台官方模型。
  if (
    input.runtime?.billingMode !== 'metered' ||
    input.runtime?.source === 'custom'
  ) {
    return {
      actualChargeCoins: 0,
      rawChargeCoins: 0,
    };
  }
  const reservation = await getBillingRequestReservationByRequestId(
    input.requestId,
  );
  if (!reservation) {
    logger.warn(
      {
        requestId: input.requestId,
        modelConfigId: input.runtime.modelConfigId,
        runtimeSource: input.runtime.source,
      },
      '计费结算缺失待结算记录',
    );
    return {
      actualChargeCoins: 0,
      rawChargeCoins: 0,
      missingReservation: true,
    };
  }
  const totalTokens = input.promptTokens + input.completionTokens;
  const costCoins = calculateTokenCostCoins({
    promptTokens: input.promptTokens,
    completionTokens: input.completionTokens,
    inputTokenPricePerMillionCoins:
      input.runtime.inputTokenPricePerMillionCoins ?? 0,
    outputTokenPricePerMillionCoins:
      input.runtime.outputTokenPricePerMillionCoins ?? 0,
  });
  const result = await settleUserModelChargeCoins(
    input.requestId,
    totalTokens,
    costCoins,
  );
  return {
    actualChargeCoins: result.actualChargeCoins,
    rawChargeCoins: result.rawChargeCoins,
  };
}

export async function settleBillingReservation(input: {
  requestId: string;
  runtime?: LlmRuntimeSnapshot | null;
  promptTokens: number;
  completionTokens: number;
}): Promise<number> {
  const result = await settleBillingReservationDetailed(input);
  return result.actualChargeCoins;
}

/**
 * 兜底结算一条陈旧的未结算预留（供 billing-sweeper 调用）。
 *
 * 正常结算依赖 API 进程内存里的 pending（携带 runtime 价格）；当请求被取消、超时、
 * 或进程重启导致 pending 丢失时，结算被跳过、预留行永久停在 charge_state='pending'。
 * 本函数不依赖内存态：从预留 metadata 取下单时记录的价格，配合调用方从对话日志找回的
 * 真实 usage 重算成本并实扣；非 metered / BYOK / 找不回 usage 时以 0 关账，
 * 确保悬挂预留被收尾、不再被反复扫描。
 *
 * @param input.requestId 预留对应的请求 ID。
 * @param input.promptTokens 从对话日志找回的真实输入 Token（找不回传 0）。
 * @param input.completionTokens 从对话日志找回的真实输出 Token（找不回传 0）。
 * @returns 结算摘要；预留不存在或已结算时返回 null。
 * @remarks settleUserModelChargeCoins 以 charge_state 幂等，本函数与正常结算并发安全。
 */
export async function recoverStalePendingReservation(input: {
  requestId: string;
  promptTokens: number;
  completionTokens: number;
}): Promise<BillingSettlementSummary | null> {
  const reservation = await getBillingRequestReservationByRequestId(
    input.requestId,
  );
  if (!reservation || reservation.charge_state === 'charged') {
    return null;
  }

  const metadata = (reservation.metadata ?? {}) as Record<string, unknown>;
  const isMetered = metadata.billingMode === 'metered';
  const isCustom = metadata.source === 'custom';

  // 非 metered 或 BYOK：成本恒 0，直接以 0 关账收尾。
  if (!isMetered || isCustom) {
    const result = await settleUserModelChargeCoins(input.requestId, 0, 0);
    return {
      actualChargeCoins: result.actualChargeCoins,
      rawChargeCoins: result.rawChargeCoins,
    };
  }

  const totalTokens = input.promptTokens + input.completionTokens;
  const costCoins = calculateTokenCostCoins({
    promptTokens: input.promptTokens,
    completionTokens: input.completionTokens,
    inputTokenPricePerMillionCoins: numberFromMetaOr0(
      metadata.inputTokenPricePerMillionCoins,
    ),
    outputTokenPricePerMillionCoins: numberFromMetaOr0(
      metadata.outputTokenPricePerMillionCoins,
    ),
  });
  const result = await settleUserModelChargeCoins(
    input.requestId,
    totalTokens,
    costCoins,
  );
  return {
    actualChargeCoins: result.actualChargeCoins,
    rawChargeCoins: result.rawChargeCoins,
  };
}

export async function getMonthlyMeteredBillingSummary(
  userId: string,
): Promise<MonthlyMeteredBillingSummary> {
  const [usedTokens, chargedCoins] = await Promise.all([
    getMonthlyTokenUsage(userId),
    getMonthlyModelChargeCoins(userId),
  ]);
  return { usedTokens, chargedCoins };
}

/**
 * 批量读取用户当月 metered 模型用量与扣费。
 *
 * @param userIds 当前页用户 ID 列表。
 * @returns userId 到月用量/扣费汇总的映射。
 */
export async function getMonthlyMeteredBillingSummariesByUserIds(
  userIds: string[],
): Promise<Map<string, MonthlyMeteredBillingSummary>> {
  const [usedTokensByUser, chargedCoinsByUser] = await Promise.all([
    getMonthlyTokenUsageByUserIds(userIds),
    getMonthlyModelChargeCoinsByUserIds(userIds),
  ]);
  return new Map(
    userIds.map((userId) => [
      userId,
      {
        usedTokens: usedTokensByUser.get(userId) ?? 0,
        chargedCoins: chargedCoinsByUser.get(userId) ?? 0,
      },
    ]),
  );
}
