/**
 * 计费 HTTP 场景服务层。
 *
 * 将计费快照和数据重置流程从 route 中抽离，
 * 让接口层只负责鉴权和返回状态码。
 */

import type {
  BillingStatusDto,
  DailyUsageRowDto,
  UsageStatsDto,
  WalletTransactionDto,
} from '@fateclaw/contracts/billing';
import type { SuccessResponse } from '@fateclaw/contracts/common';

import {
  getAccountsByUserId,
  getUserById,
  getVisibleWalletTransactionsByUserId,
  resetUserData,
  resetUserMessages,
  updateSoulContent,
  updateUserSoulContent,
} from '#infrastructure/db';
import { getDailyUsageRows, getUsageStats } from '#infrastructure/daily-usage';
import { getMonthlyMeteredBillingSummary } from './plans.js';
import { walletBalanceSummary } from './wallet.js';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import {
  toBillingStatusDto,
  toDailyUsageRowsDto,
  toWalletTransactionsDto,
  toUsageStatsDto,
} from '#contracts-adapter/billing-contract';

export async function getBillingOverview(
  userId: string,
): Promise<ServiceResult<BillingStatusDto>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }

  const billing = await getMonthlyMeteredBillingSummary(user.id);
  const wallet = walletBalanceSummary(user);
  return ok(toBillingStatusDto({ billing, wallet }));
}

export async function getBillingUsage(
  userId: string,
): Promise<ServiceResult<UsageStatsDto>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  return ok(toUsageStatsDto(await getUsageStats(user.id)));
}

export async function getBillingDailyUsage(
  userId: string,
): Promise<ServiceResult<DailyUsageRowDto[]>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  return ok(toDailyUsageRowsDto(await getDailyUsageRows(user.id)));
}

export async function getBillingTransactions(
  userId: string,
  limit: number,
  before?: string,
): Promise<ServiceResult<WalletTransactionDto[]>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  return ok(
    toWalletTransactionsDto(
      await getVisibleWalletTransactionsByUserId(user.id, limit, before),
    ),
  );
}

export async function resetBillingScope(
  userId: string,
  scope: 'all' | 'messages' | 'memories',
): Promise<ServiceResult<SuccessResponse>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }

  // Soul is the persona, not memory; this reset clears both.
  const clearSoulAndMemory = async (accountIds: string[]) => {
    await updateUserSoulContent(user.id, '');
    for (const accountId of accountIds) await updateSoulContent(accountId, '');
    const { clearMemory } = await import('#modules/memory/service');
    await clearMemory(user.id);
  };

  switch (scope) {
    case 'messages':
      await resetUserMessages(user.id);
      break;
    case 'memories':
      await clearSoulAndMemory(
        (await getAccountsByUserId(user.id)).map((a) => a.id),
      );
      break;
    case 'all':
    default: {
      await clearSoulAndMemory(await resetUserData(user.id));
      break;
    }
  }

  return ok({ success: true });
}
