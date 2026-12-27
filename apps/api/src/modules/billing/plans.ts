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

export interface BillingSettlementSummary {
  actualChargeCoins: number;
  rawChargeCoins: number;
  missingReservation?: boolean;
}

const TOKEN_PRICE_DENOMINATOR = 1_000_000;
export const BILLING_ARREARS_MESSAGE = '积分已欠费，请补充积分后继续使用';
export const BILLING_PRICE_MISCONFIGURED_MESSAGE =
  '模型计费未正确配置，请联系管理员';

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

export async function settleBillingReservationDetailed(input: {
  requestId: string;
  runtime?: LlmRuntimeSnapshot | null;
  promptTokens: number;
  completionTokens: number;
}): Promise<BillingSettlementSummary> {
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
