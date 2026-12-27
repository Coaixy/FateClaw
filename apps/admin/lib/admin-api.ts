import type {
  AdminModelSettingsOverviewDto,
  AdminModelSettingsUpdateDto,
} from '@fateclaw/contracts/model-settings';
import type {
  ChatSessionDto,
  ClientProfileDto,
  MessageDto,
} from '@fateclaw/contracts/chat';
import type {
  AdminCustomSkillDto,
  AdminCustomSkillSummaryDto,
} from '@fateclaw/contracts/skills';
import type { AdminStatusStatsDto } from '@fateclaw/contracts/billing';

import { adminSystemApi } from './admin-system-api';
import { adminBillingApi } from './admin-billing-api';
import { adminUsersApi } from './admin-users-api';
import { adminConversationsApi } from './admin-conversations-api';
import { adminSkillsApi } from './admin-skills-api';
import { adminRequest } from './admin-http';
export {
  AdminApiError,
  isAdminConflictError,
  adminRequest,
  getAdminKey,
  hasPersistentAdminKey,
  setAdminKey,
  clearAdminKey,
  isAdminUnauthorizedError,
  isAdminForbiddenError,
  formatAdminErrorMessage,
} from './admin-http';

export type {
  AdminRole,
  AdminScope,
  AdminHomePath,
  AdminSessionDto as AdminSession,
} from '@fateclaw/contracts/auth';

/** 管理后台完整运行状态统计。 */
export type AdminStatusStats = AdminStatusStatsDto;

export interface AdminUser {
  id: string;
  phone: string | null;
  phone_verified: boolean;
  role: 'consumer' | 'creator' | 'both' | 'admin';
  created_at: string;
  account_count: number;
  usage: UsageStats;
  monthly_tokens_used: number;
  monthly_charged_coins: number;
  purchased_coins: number;
  bonus_coins: number;
  reserved_coins: number;
  available_coins: number;
}

export interface AdminUsersPageResult {
  items: AdminUser[];
  total: number;
  page: number;
  page_size: number;
}

export interface WalletTransaction {
  id: string;
  user_id: string;
  kind: string;
  amount_coins: number;
  reserved_delta_coins: number;
  balance_source: 'purchased' | 'bonus' | 'mixed' | null;
  balance_grant_id: string | null;
  request_id: string | null;
  note: string | null;
  metadata: unknown;
  created_at: string;
}

/** 管理后台赠送余额批次行。 */
export interface AdminBalanceGrant {
  id: string;
  user_id: string;
  source: string;
  granted_by: string | null;
  amount_coins: number;
  remaining_coins: number;
  note: string | null;
  expires_at: string | null;
  status: 'active' | 'exhausted' | 'expired' | 'revoked';
  created_at: string;
  updated_at: string;
}

export interface AdminAccount {
  id: string;
  user_id: string;
  name: string;
  base_url: string;
  enabled: boolean;
  created_at: string;
  owner_id: string | null;
}

export interface UsageStats {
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

export type AdminRechargeStatsRange =
  'today' | '7d' | '30d' | 'month' | 'custom' | 'all';

export interface AdminRechargePeriodStats {
  range: AdminRechargeStatsRange;
  label: string;
  start_date: string | null;
  end_date: string | null;
  paid_orders: number;
  paid_users: number;
  total_recharge_coins: number;
}

export interface UserDetail {
  user: AdminUser;
  accounts: AdminAccount[];
  usage: UsageStats;
}

export interface GlobalStats {
  total_users: number;
  total_recharge_orders: number;
  paid_recharge_orders: number;
  pending_recharge_orders: number;
  failed_recharge_orders: number;
  paid_recharge_users: number;
  total_recharge_coins: number;
  today_recharge_coins: number;
  held_billing_reservations: number;
  pending_billing_reservations: number;
  total_purchased_coins: number;
  total_bonus_coins: number;
  total_reserved_coins: number;
  total_available_coins: number;
  negative_balance_users: number;
  total_accounts: number;
  enabled_accounts: number;
  total_messages: number;
  total_input_tokens: number;
  total_output_tokens: number;
  total_tokens: number;
  today_messages: number;
  today_input_tokens: number;
  today_output_tokens: number;
  today_total_tokens: number;
  recent_signups_7d: number;
  usage_series: {
    date: string;
    messages: number;
    tokens: number;
    active_users: number;
  }[];
  recent_activity: {
    start: string;
    finish: string;
    requests: number;
    tokens: number;
    active_users: number;
  }[];
  recharge_period: AdminRechargePeriodStats;
}

export type AdminRechargeOrderStatus = 'pending' | 'paid' | 'failed';
export type AdminRechargePayType = 'alipay' | 'wechat';

/** 管理后台充值订单行。 */
export interface AdminRechargeOrder {
  id: string;
  user_id: string | null;
  user_phone: string | null;
  trade_id: string;
  provider: string;
  provider_trade_id: string | null;
  pay_type: AdminRechargePayType;
  amount_coins: number;
  pay_url: string | null;
  status: AdminRechargeOrderStatus;
  credit_status: 'pending' | 'credited' | 'reconciliation_required';
  paid_at: string | null;
  notified_at: string | null;
  metadata: unknown;
  created_at: string;
  updated_at: string;
}

/** 管理后台充值订单列表响应。 */
export interface AdminRechargeOrdersResponse {
  orders: AdminRechargeOrder[];
  total: number;
}

export type AdminBillingHoldState = 'none' | 'held' | 'released';
export type AdminBillingChargeState = 'pending' | 'charged';

/** 管理后台请求级计费预约记录。 */
export interface AdminBillingRequestReservation {
  request_id: string;
  user_id: string;
  model_config_id: string | null;
  year_month: string;
  reserved_coins: number;
  hold_state: AdminBillingHoldState;
  charge_state: AdminBillingChargeState;
  actual_charge_coins: number;
  total_overage_tokens: number;
  total_overage_cost_coins: number;
  note: string | null;
  metadata: unknown;
  released_at: string | null;
  charged_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 管理后台请求级计费预约分页响应。 */
export interface AdminBillingReservationsResponse {
  reservations: AdminBillingRequestReservation[];
  total: number;
}

/** 手动修复陈旧计费预留后的摘要。 */
export interface AdminBillingReconcileResult {
  released: number;
  requestIds: string[];
}

/** 管理后台全局余额流水行。 */
export interface AdminWalletTransaction extends WalletTransaction {
  user_phone: string | null;
}

/** 管理后台全局余额流水列表响应。 */
export interface AdminWalletTransactionsResponse {
  transactions: AdminWalletTransaction[];
  total: number;
}

export interface AdminMessage {
  id: string;
  account_id: string;
  sender: string;
  sender_name: string;
  content: string;
  timestamp: string;
  is_from_me: boolean;
  is_bot_message: boolean;
  session_id: string | null;
  session_title: string | null;
  deleted_at: string | null;
  session_deleted_at: string | null;
}

export interface AdminMessagesResponse {
  messages: AdminMessage[];
  total: number;
}

export interface AdminChatSession {
  id: string;
  account_id: string;
  account_name: string;
  owner_user_id: string | null;
  owner_phone: string | null;
  title: string;
  created_at: string;
  updated_at: string;
  message_count: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  deleted_at: string | null;
  pi_session_archived_at: string | null;
  pi_session_archive_reason: string | null;
}

export interface AdminChatSessionsResponse {
  sessions: AdminChatSession[];
  total: number;
}

/** 管理后台查看单条会话完整内容的响应（含消息列表与可选客户档案，复用用户侧 DTO）。 */
export interface AdminChatSessionDetailResponse {
  session: ChatSessionDto;
  messages: MessageDto[];
  client?: ClientProfileDto;
}

export interface AdminSkillGlobalConfig {
  skill_name: string;
  globally_enabled: boolean;
  updated_at: string;
  description: string;
  dir: string;
}

export type AdminCustomSkill = AdminCustomSkillDto;
export type AdminCustomSkillSummary = AdminCustomSkillSummaryDto;

export interface AdminRechargePaymentConfig {
  enabled: boolean;
  min_coins: string;
  max_coins: string;
  epay_url_prefix: string;
  epay_platform_id: number | null;
  epay_merchant_private_key: string;
  epay_platform_public_key: string;
  epay_merchant_key: string;
  notify_url: string;
  return_url: string;
  updated_at: string;
}

/**
 * 管理后台提交的充值配置；支付回调地址由后端生成。
 */
export type AdminRechargePaymentConfigUpdate = Omit<
  AdminRechargePaymentConfig,
  'notify_url' | 'return_url' | 'updated_at'
>;

export type AdminSystemConfigOverview = AdminModelSettingsOverviewDto;
export type AdminModelSettingsUpdate = AdminModelSettingsUpdateDto;

/** 运行时基础设施状态快照（对应 GET /api/admin/runtime-status）。 */
export interface AdminRuntimeStatus {
  generatedAt: string;
  uptime: number | null;
  limit: number;
  queued: number;
  running: number;
  delivering: number;
  unsettled: number;
  oldest: number;
  interrupted: number;
  completed: number;
  firstAnswer: number | null;
  firstAnswerP95: number | null;
  totalTimeP95: number | null;
  totalTime: number | null;
  queueTime: number | null;
  nodes: {
    id: string;
    name: string;
    active: number;
    calls: number;
    failed: number;
    limited: number;
    pending: number;
    firstResponse: number | null;
    status: 'normal' | 'paused' | 'disabled';
  }[];
}

export const admin = {
  ...adminSystemApi,
  ...adminBillingApi,
  ...adminUsersApi,
  ...adminConversationsApi,
  ...adminSkillsApi,
};

export type ConversationLogSummary =
  import('@fateclaw/contracts/chat').AdminConversationLogDto;

export const adminLogs = {
  list: (filters: {
    accountId?: string;
    q?: string;
    source?: string;
    result?: string;
    charge?: string;
    minMs?: string;
    chart?: string;
    since?: string;
    limit: number;
    offset: number;
  }) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filters))
      if (value) params.set(key, String(value));
    return adminRequest<ConversationLogSummary[]>(
      `/api/admin/logs?${params.toString()}`,
    );
  },
  clearUser: (userId: string) =>
    adminRequest<{ success: boolean; deleted_count: number }>(
      `/api/admin/users/${encodeURIComponent(userId)}/logs`,
      { method: 'DELETE' },
    ),
};
