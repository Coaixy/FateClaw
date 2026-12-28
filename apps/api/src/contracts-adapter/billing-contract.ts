import type {
  BillingStatusDto,
  DailyUsageRowDto,
  RechargeOrderDto,
  RechargeStatsDto,
  UsageStatsDto,
  WalletTransactionDto,
} from '@fateclaw/contracts/billing';

import type { RechargeOrderRow, RechargeStatsRow } from '#infrastructure/db';
import type { MonthlyMeteredBillingSummary } from '#modules/billing/plans';
import type { WalletBalanceSummary } from '#modules/billing/wallet';

export type WalletBalanceDto = Pick<
  BillingStatusDto,
  'purchased_coins' | 'bonus_coins' | 'reserved_coins' | 'available_coins'
>;

export function toWalletBalanceDto(
  wallet: Pick<
    WalletBalanceSummary,
    'purchasedCoins' | 'bonusCoins' | 'reservedCoins' | 'availableCoins'
  >,
): WalletBalanceDto {
  return {
    purchased_coins: wallet.purchasedCoins,
    bonus_coins: wallet.bonusCoins,
    reserved_coins: wallet.reservedCoins,
    available_coins: wallet.availableCoins,
  };
}

export function toBillingStatusDto(data: {
  billing: MonthlyMeteredBillingSummary;
  wallet: WalletBalanceSummary;
}): BillingStatusDto {
  return {
    monthly_tokens_used: data.billing.usedTokens,
    monthly_charged_coins: data.billing.chargedCoins,
    ...toWalletBalanceDto(data.wallet),
  };
}

export function toUsageStatsDto(data: UsageStatsDto): UsageStatsDto {
  return data;
}

export function toDailyUsageRowsDto(
  rows: DailyUsageRowDto[],
): DailyUsageRowDto[] {
  return rows;
}

export function toWalletTransactionsDto(
  rows: WalletTransactionDto[],
): WalletTransactionDto[] {
  return rows;
}

export function toRechargeOrderDto(row: RechargeOrderRow): RechargeOrderDto {
  return {
    id: row.id,
    user_id: row.user_id,
    trade_id: row.trade_id,
    provider: row.provider,
    provider_trade_id: row.provider_trade_id,
    pay_type: row.pay_type,
    amount_coins: row.amount_coins,
    pay_url: row.pay_url,
    status: row.status,
    credit_status: row.credit_status,
    paid_at: row.paid_at,
    notified_at: row.notified_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function toRechargeOrdersDto(
  rows: RechargeOrderRow[],
): RechargeOrderDto[] {
  return rows.map(toRechargeOrderDto);
}

export function toRechargeStatsDto(
  row: RechargeStatsRow,
  limits: RechargeStatsDto['limits'],
): RechargeStatsDto {
  return {
    limits,
    total_paid_orders: row.total_paid_orders,
    total_recharge_coins: row.total_recharge_coins,
    last_paid_at: row.last_paid_at,
  };
}
