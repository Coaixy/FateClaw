export interface UsageStatsDto {
  total_messages: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  monthly_messages: number;
  today_messages: number;
  today_input_tokens: number;
  today_output_tokens: number;
  today_total_tokens: number;
}

export interface PublicStatusTokenUsagePointDto {
  date: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface AdminStatusStatsDto {
  today_messages: number;
  registered_users: number;
  today_total_tokens: number;
  processing_sessions: number;
  token_usage_series: PublicStatusTokenUsagePointDto[];
}

export interface DailyUsageRowDto {
  date: string;
  msg_count: number;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  official_model_charge_coins: number;
}

export interface WalletTransactionDto {
  reply_session_id?: string | null;
  reply_message_id?: string | null;
  reply_archived?: boolean;
  id: string;
  user_id: string;
  kind: string;
  amount_coins: number;
  balance_source: 'purchased' | 'bonus' | 'mixed' | null;
  balance_grant_id: string | null;
  request_id: string | null;
  note: string | null;
  metadata: unknown;
  created_at: string;
}

export interface BillingStatusDto {
  monthly_tokens_used: number;
  monthly_charged_coins: number;
  purchased_coins: number;
  bonus_coins: number;
  reserved_coins: number;
  available_coins: number;
}

export type RechargePayTypeDto = 'alipay' | 'wechat';
export type RechargeOrderStatusDto = 'pending' | 'paid' | 'failed';

export function isRechargeAmount(value: string): boolean {
  return /^\d{1,12}(\.\d{1,2})?$/.test(value) && Number(value) > 0;
}

export interface RechargeOrderDto {
  id: string;
  user_id: string | null;
  trade_id: string;
  provider: string;
  provider_trade_id: string | null;
  pay_type: RechargePayTypeDto;
  amount_coins: number;
  pay_url: string | null;
  status: RechargeOrderStatusDto;
  credit_status: 'pending' | 'credited' | 'reconciliation_required';
  paid_at: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateRechargeOrderResponseDto {
  order: RechargeOrderDto;
  pay_url: string;
}

export interface RechargeStatsDto {
  total_paid_orders: number;
  total_recharge_coins: number;
  last_paid_at: string | null;
  limits: { min_coins: number; max_coins: number } | null;
}

interface RechargeSettings {
  enabled: boolean;
  min_coins: string;
  max_coins: string;
  epay_url_prefix: string;
  epay_platform_id: number | null;
  epay_platform_public_key: string;
}

export interface AdminRechargePaymentConfigDto extends RechargeSettings {
  has_merchant_private_key: boolean;
  has_merchant_key: boolean;
  notify_url: string;
  return_url: string;
  updated_at: string;
}

/** Omit a credential to keep the value already stored for this merchant. */
export interface AdminRechargePaymentConfigUpdateDto extends RechargeSettings {
  epay_merchant_private_key?: string;
  epay_merchant_key?: string;
}
