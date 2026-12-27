/**
 * 管理后台服务层。
 *
 * 对外暴露管理端需要的领域能力，避免 route 直接拼装
 * 数据库、系统配置与计费模块的细节。
 */

import crypto from 'node:crypto';

import bcrypt from 'bcryptjs';
import type { AdminStatusStatsDto } from '@fateclaw/contracts/billing';

import {
  adjustUserPurchasedBalance,
  createUser,
  deleteConversationLogsByAccountIds,
  deleteUser,
  getAccountCountsByOwnerIds,
  getAccountsByUserId,
  getAdminGlobalStats,
  getAllSkillGlobalConfigs,
  getChatSessionsForAdmin,
  getConversationLogById,
  getConversationLogByRequestId,
  getConversationLogSummaries,
  getCustomSkillForAdmin,
  getCustomSkillsForAdmin,
  getMessagesForAdmin,
  getBalanceGrantsByUserId,
  getUserById,
  getUserByPhone,
  getWalletTransactionsByUserId,
  grantBonusBalance,
  listUsersPageForAdmin,
  listBillingRequestReservations,
  listBillingRequestReservationsPageForAdmin,
  listRechargeOrdersForAdmin,
  listWalletTransactionsForAdmin,
  reconcileStaleBillingReservations,
  setSkillGlobalEnabled,
  updateUserPasswordHash,
  getChatSessionByIdForAdmin,
  getClientProfileByIdForAdmin,
  getSessionMessagesForAdmin,
} from '#infrastructure/db';
import { calculateAvailableSpendableCoins } from '#shared/balance-coins';
import {
  getAdminStatusStats,
  getUsageStats,
  getUsageStatsByUserIds,
} from '#infrastructure/daily-usage';
import {
  getSystemConfigOverview,
  saveOfficialModelSettings,
} from '#modules/system/system-config';
import {
  getMonthlyMeteredBillingSummary,
  getMonthlyMeteredBillingSummariesByUserIds,
} from '#modules/billing/plans';
import {
  getAdminRechargePaymentConfig,
  updateAdminRechargePaymentConfig,
} from '#modules/billing/recharge-service';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';
import { getWebChatRuntimeId } from '#modules/chat/web-chat-runtime';
import {
  isValidMainlandChinaPhone,
  normalizePhoneNumber,
} from '#modules/user/phone';
import type { User, UserRole } from '#shared/types';
import type {
  ChatSessionDto,
  ClientProfileDto,
  MessageDto,
} from '@fateclaw/contracts/chat';
import {
  toChatSessionDto,
  toMessageDto,
} from '#contracts-adapter/chat-contract';
import { toClientProfileDto } from '#modules/chat/client-profile-service';
import { fail, ok, type ServiceResult } from '#shared/service-result';

export { getAdminModelKey } from '#infrastructure/repositories/config-repository';

const ADMIN_CREATE_USER_SALT_ROUNDS = 10;
const ADMIN_CREATE_USER_PASSWORD_MIN_LENGTH = 8;

export {
  adjustUserPurchasedBalance,
  deleteConversationLogsByAccountIds,
  deleteUser,
  getAdminGlobalStats,
  getAdminRechargePaymentConfig,
  getChatSessionsForAdmin,
  getConversationLogById,
  getConversationLogByRequestId,
  getConversationLogSummaries,
  getCustomSkillForAdmin,
  getCustomSkillsForAdmin,
  getMessagesForAdmin,
  getBalanceGrantsByUserId,
  getSystemConfigOverview,
  saveOfficialModelSettings,
  getUserById,
  getWalletTransactionsByUserId,
  grantBonusBalance,
  listBillingRequestReservations,
  listBillingRequestReservationsPageForAdmin,
  listRechargeOrdersForAdmin,
  listWalletTransactionsForAdmin,
  reconcileStaleBillingReservations,
  setSkillGlobalEnabled,
  updateAdminRechargePaymentConfig,
};

/**
 * 管理员查看单条会话完整详情：会话信息 + 全部消息 + 关联客户档案。
 *
 * 无 user 归属过滤、不过滤归档态（admin 有权查看任意会话）。消息与会话走与用户侧
 * 完全相同的 DTO 适配器，保证后台看到的内容与用户一致（含卦象 tool_context、metadata）。
 *
 * @param sessionId chat_sessions.id。
 * @returns session / messages / client（仅当会话绑定客户档案时）；会话不存在返回 404。
 */
export async function getAdminChatSessionDetail(sessionId: string): Promise<
  ServiceResult<{
    session: ChatSessionDto;
    messages: MessageDto[];
    client?: ClientProfileDto;
  }>
> {
  const sessionRow = await getChatSessionByIdForAdmin(sessionId);
  if (!sessionRow) {
    return fail(404, '会话不存在');
  }

  const messageRows = await getSessionMessagesForAdmin(sessionId);

  // 会话若绑定了客户档案，顺带返回客户信息（admin 视角无 owner 隔离）。
  let client: ClientProfileDto | undefined;
  if (sessionRow.client_id) {
    const clientRow = await getClientProfileByIdForAdmin(sessionRow.client_id);
    if (clientRow) {
      client = toClientProfileDto(clientRow);
    }
  }

  return ok({
    session: toChatSessionDto(sessionRow),
    messages: messageRows.map(toMessageDto),
    ...(client !== undefined ? { client } : {}),
  });
}

export interface AdminUserListOptions {
  page?: number;
  pageSize?: number;
  query?: string;
}

export type AdminUserListItem = Omit<User, 'password_hash'> & {
  account_count: number;
  usage: Awaited<ReturnType<typeof getUsageStats>>;
  monthly_tokens_used: number;
  monthly_charged_coins: number;
  purchased_coins: number;
  bonus_coins: number;
  reserved_coins: number;
  available_coins: number;
};

export interface AdminUsersPageResult {
  items: AdminUserListItem[];
  total: number;
  page: number;
  page_size: number;
}

const ADMIN_USERS_DEFAULT_PAGE_SIZE = 50;
const ADMIN_USERS_MAX_PAGE_SIZE = 100;

/**
 * 读取管理后台完整运行状态统计。
 *
 * @returns 全站消息、用户、队列和 Token 趋势指标。
 */
export async function getAdminStatusOverview(): Promise<AdminStatusStatsDto> {
  return getAdminStatusStats();
}

/**
 * 管理后台按用户清空日志：同时覆盖站内 AI Chat runtime 和用户绑定账号。
 */
export async function deleteConversationLogsForAdminUser(
  userId: string,
): Promise<number> {
  const accounts = await getAccountsByUserId(userId);
  const accountIds = new Set<string>([getWebChatRuntimeId(userId)]);
  for (const account of accounts) {
    accountIds.add(account.id);
  }
  return deleteConversationLogsByAccountIds([...accountIds]);
}

export async function createAdminUser(input: {
  phone: string;
  password: string;
  role: UserRole;
  phoneVerified: boolean;
}): Promise<{ id: string }> {
  const normalizedPhone = normalizePhoneNumber(input.phone);
  if (!isValidMainlandChinaPhone(normalizedPhone)) {
    throw new Error('手机号格式不正确');
  }
  if (input.password.length < ADMIN_CREATE_USER_PASSWORD_MIN_LENGTH) {
    throw new Error(`密码至少 ${ADMIN_CREATE_USER_PASSWORD_MIN_LENGTH} 位`);
  }
  const existing = await getUserByPhone(normalizedPhone);
  if (existing) {
    throw new Error('该手机号已存在');
  }

  const now = new Date().toISOString();
  const user: User = {
    id: crypto.randomUUID(),
    phone: normalizedPhone,
    phone_verified: input.phoneVerified,
    password_hash: await bcrypt.hash(
      input.password,
      ADMIN_CREATE_USER_SALT_ROUNDS,
    ),
    role: input.role,
    purchased_coins: 0,
    bonus_coins: 0,
    reserved_coins: 0,
    created_at: now,
  };

  try {
    await createUser(user);
  } catch (err) {
    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      err.code === '23505'
    ) {
      throw new Error('该手机号已存在', { cause: err });
    }
    throw err;
  }

  return { id: user.id };
}

/**
 * 管理员重置用户密码，并撤销旧登录态。
 *
 * @param input.userId 目标用户 ID。
 * @param input.password 新密码，至少 8 位。
 * @returns 更新后的用户 ID 和认证令牌版本。
 * @remarks 该能力不校验旧密码，必须只暴露给 owner 级后台密钥。
 */
export async function resetAdminUserPassword(input: {
  userId: string;
  password: string;
}): Promise<{ id: string; auth_token_version: number }> {
  if (input.password.length < ADMIN_CREATE_USER_PASSWORD_MIN_LENGTH) {
    throw new Error(`密码至少 ${ADMIN_CREATE_USER_PASSWORD_MIN_LENGTH} 位`);
  }
  const user = await getUserById(input.userId);
  if (!user) {
    throw new Error('用户不存在');
  }
  const updated = await updateUserPasswordHash(
    input.userId,
    await bcrypt.hash(input.password, ADMIN_CREATE_USER_SALT_ROUNDS),
  );
  return {
    id: updated.id,
    auth_token_version: updated.auth_token_version ?? 0,
  };
}

/**
 * 聚合用户列表页需要的统计信息。
 */
export async function listAdminUsersWithStats(
  options: AdminUserListOptions = {},
): Promise<AdminUsersPageResult> {
  const page = Math.max(1, Math.trunc(options.page ?? 1));
  const pageSize = Math.min(
    ADMIN_USERS_MAX_PAGE_SIZE,
    Math.max(1, Math.trunc(options.pageSize ?? ADMIN_USERS_DEFAULT_PAGE_SIZE)),
  );
  const { users, total } = await listUsersPageForAdmin({
    limit: pageSize,
    offset: (page - 1) * pageSize,
    query: options.query,
  });
  const userIds = users.map((user) => user.id);
  const [accountCounts, usageStats, monthlyBillings] = await Promise.all([
    getAccountCountsByOwnerIds(userIds),
    getUsageStatsByUserIds(userIds),
    getMonthlyMeteredBillingSummariesByUserIds(userIds),
  ]);

  return {
    items: users.map(({ password_hash: _passwordHash, ...safe }) => {
      const monthlyBilling = monthlyBillings.get(safe.id) ?? {
        usedTokens: 0,
        chargedCoins: 0,
      };
      return {
        ...safe,
        account_count: accountCounts.get(safe.id) ?? 0,
        usage:
          usageStats.get(safe.id) ??
          ({
            total_messages: 0,
            total_input_tokens: 0,
            total_output_tokens: 0,
            total_tokens: 0,
            monthly_messages: 0,
            today_messages: 0,
            today_input_tokens: 0,
            today_output_tokens: 0,
            today_total_tokens: 0,
          } satisfies Awaited<ReturnType<typeof getUsageStats>>),
        monthly_tokens_used: monthlyBilling.usedTokens,
        monthly_charged_coins: monthlyBilling.chargedCoins,
        purchased_coins: safe.purchased_coins,
        bonus_coins: safe.bonus_coins,
        reserved_coins: safe.reserved_coins,
        available_coins: calculateAvailableSpendableCoins(safe),
      };
    }),
    total,
    page,
    page_size: pageSize,
  };
}

/**
 * 聚合单用户详情页需要的统计与账号信息。
 */
export async function getAdminUserDetail(userId: string): Promise<{
  user: AdminUserListItem;
  accounts: Array<Record<string, unknown>>;
  usage: Awaited<ReturnType<typeof getUsageStats>>;
} | null> {
  const user = await getUserById(userId);
  if (!user) {
    return null;
  }

  const { password_hash: _passwordHash, ...safe } = user;
  const [accounts, usage, monthlyBilling] = await Promise.all([
    getAccountsByUserId(userId),
    getUsageStats(userId),
    getMonthlyMeteredBillingSummary(userId),
  ]);

  return {
    user: {
      ...safe,
      account_count: accounts.length,
      usage,
      monthly_tokens_used: monthlyBilling.usedTokens,
      monthly_charged_coins: monthlyBilling.chargedCoins,
      available_coins: calculateAvailableSpendableCoins(safe),
    },
    accounts: accounts.map(({ bot_token: _botToken, ...rest }) => rest),
    usage,
  };
}

/**
 * 聚合系统排盘全局状态列表。
 */
export async function listAdminGlobalSkills() {
  const [configs, catalog] = await Promise.all([
    getAllSkillGlobalConfigs(),
    Promise.resolve(listPaipanRegistry()),
  ]);
  const configMap = new Map(
    configs.map((config) => [config.skill_name, config]),
  );

  return catalog.map((skill) => {
    const config = configMap.get(skill.name);
    return {
      skill_name: skill.name,
      globally_enabled: config?.globally_enabled ?? false,
      dir: skill.dir,
      description: skill.description,
      updated_at: config?.updated_at ?? null,
    };
  });
}

/**
 * 判断系统排盘是否存在。
 */
export function hasOfficialSkill(name: string): boolean {
  return listPaipanRegistry().some((skill) => skill.name === name);
}
