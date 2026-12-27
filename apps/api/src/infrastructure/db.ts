import { detachBillingAccount } from '#infrastructure/repositories/account-closure';
import pg from 'pg';

import { DATABASE_URL } from './config.js';
import {
  closeDbPool,
  getDbPool as getSharedDbPool,
  initDbPool,
} from './db-pool.js';
import { runDatabaseMigrations } from '#infrastructure/migrations/runner';
import {
  beginBulkMemoryRemoval,
  reconcileRemovedMemorySources,
} from '#modules/memory/repository';
import {
  bindAccountToUser,
  createAccount,
  deleteAccount,
  getAccount,
  getAccountCountsByOwnerIds,
  getAccountsByUserId,
  getAllAccounts,
  getEnabledAccounts,
  getSingleAccountIdIfOnlyOne,
  getSoulContent,
  updateAccount,
  updateSoulContent,
} from '#infrastructure/repositories/accounts-repository';
import {
  getAdminGlobalStats,
  getChatSessionsForAdmin,
  getCustomSkillForAdmin,
  getCustomSkillsForAdmin,
  getMessagesForAdmin,
} from '#infrastructure/repositories/admin-repository';
import {
  adjustUserPurchasedBalance,
  expireUserBonusBalanceBefore,
  getBillingRequestReservationByRequestId,
  getMonthlyModelChargeCoins,
  getMonthlyModelChargeCoinsByUserIds,
  getBalanceGrantsByUserId,
  getRechargeOrderByTradeId,
  getRechargeOrderByTradeIdForUser,
  getRechargePaymentConfig,
  getRechargeStatsByUserId,
  getVisibleWalletTransactionsByUserId,
  getWalletTransactionsByUserId,
  grantBonusBalance,
  insertRechargeOrder,
  listBillingRequestReservations,
  listBillingRequestReservationsPageForAdmin,
  listStalePendingReservations,
  listRechargeOrdersForAdmin,
  listRechargeOrdersByUserId,
  listWalletTransactionsForAdmin,
  markRechargeOrderFailed,
  markRechargeOrderPaymentCreated,
  reconcileStaleBillingReservations,
  reserveUserBalanceCoins,
  settleRechargeOrderPaid,
  settleUserModelChargeCoins,
  updateRechargePaymentConfig,
} from '#infrastructure/repositories/billing-repository';
import type {
  RechargeOrderRow,
  RechargePayType,
  RechargePaymentConfigRow,
  RechargeStatsRow,
} from '#infrastructure/repositories/billing-repository';
import {
  archiveChatSession,
  createChatSession,
  getArchivedChatSessionsByUserId,
  getChatSession,
  getChatSessionByIdForAdmin,
  getChatSessionsByClientId,
  getChatSessionsByUserId,
  getSharedChatSessionByToken,
  getRecentMessages,
  getSessionMessages,
  getSessionMessagesForAdmin,
  getSessionMessagesWithToolContext,
  getSessionMessageById,
  mergeMessageMetadata,
  resetUserMessages,
  restoreArchivedChatSession,
  shareOwnedChatSession,
  storeMessage,
  touchChatSession,
  updateChatSessionTitle,
} from '#infrastructure/repositories/chat-repository';
import {
  getClientProfile,
  getClientProfileByIdForAdmin,
} from '#infrastructure/repositories/client-profiles-repository';
import {
  createConfigAuditLog,
  getPlatformModelSettings,
  getPlatformModelRuntimeSettings,
  savePlatformModelConfig,
} from '#infrastructure/repositories/config-repository';
import {
  deleteConversationLogsByAccountIds,
  getConversationLogById,
  getConversationLogByRequestId,
  getConversationLogSummaries,
  purgeExpiredTraceEvents,
  storeConversationLog,
} from '#infrastructure/repositories/conversation-log-repository';
import {
  createUser,
  createUserUsing,
  listUsersPageForAdmin,
  getUserByAccountId,
  getUserById,
  getUserByPhone,
  getUserSoulEditEnabled,
  getUserSoulContent,
  updateUserSoulEditEnabled,
  updateUserPasswordHash,
  updateUserSoulContent,
} from '#infrastructure/repositories/users-repository';
import {
  getAllSkillGlobalConfigs,
  getResolvedEnabledOfficialSkillNames,
  seedOfficialSkills,
  setSkillGlobalEnabled,
} from '#infrastructure/repositories/skill-catalog-repository';
export {
  adjustUserPurchasedBalance,
  archiveChatSession,
  bindAccountToUser,
  createAccount,
  createChatSession,
  createConfigAuditLog,
  createUser,
  createUserUsing,
  deleteAccount,
  deleteConversationLogsByAccountIds,
  expireUserBonusBalanceBefore,
  getAccount,
  getAccountCountsByOwnerIds,
  getAccountsByUserId,
  getAdminGlobalStats,
  getAllSkillGlobalConfigs,
  getAllAccounts,
  getSingleAccountIdIfOnlyOne,
  getBillingRequestReservationByRequestId,
  getArchivedChatSessionsByUserId,
  getChatSession,
  getChatSessionByIdForAdmin,
  getChatSessionsByClientId,
  getChatSessionsByUserId,
  getChatSessionsForAdmin,
  getClientProfile,
  getClientProfileByIdForAdmin,
  getConversationLogById,
  getConversationLogByRequestId,
  getConversationLogSummaries,
  getCustomSkillForAdmin,
  getCustomSkillsForAdmin,
  getEnabledAccounts,
  getMonthlyModelChargeCoins,
  getMonthlyModelChargeCoinsByUserIds,
  getMessagesForAdmin,
  getBalanceGrantsByUserId,
  getRechargeOrderByTradeId,
  getRechargeOrderByTradeIdForUser,
  getRechargePaymentConfig,
  getRechargeStatsByUserId,
  getRecentMessages,
  getResolvedEnabledOfficialSkillNames,
  getSessionMessageById,
  getSessionMessages,
  getSessionMessagesForAdmin,
  getSessionMessagesWithToolContext,
  getSharedChatSessionByToken,
  getSoulContent,
  getPlatformModelSettings,
  getPlatformModelRuntimeSettings,
  getUserByAccountId,
  getUserById,
  getUserByPhone,
  getUserSoulEditEnabled,
  getUserSoulContent,
  getVisibleWalletTransactionsByUserId,
  getWalletTransactionsByUserId,
  grantBonusBalance,
  insertRechargeOrder,
  listBillingRequestReservations,
  listBillingRequestReservationsPageForAdmin,
  listStalePendingReservations,
  listRechargeOrdersForAdmin,
  listRechargeOrdersByUserId,
  listWalletTransactionsForAdmin,
  listUsersPageForAdmin,
  markRechargeOrderFailed,
  markRechargeOrderPaymentCreated,
  purgeExpiredTraceEvents,
  reconcileStaleBillingReservations,
  resetUserMessages,
  restoreArchivedChatSession,
  reserveUserBalanceCoins,
  savePlatformModelConfig,
  seedOfficialSkills,
  setSkillGlobalEnabled,
  shareOwnedChatSession,
  settleRechargeOrderPaid,
  settleUserModelChargeCoins,
  mergeMessageMetadata,
  storeMessage,
  storeConversationLog,
  touchChatSession,
  updateAccount,
  updateChatSessionTitle,
  updateSoulContent,
  updateRechargePaymentConfig,
  updateUserPasswordHash,
  updateUserSoulEditEnabled,
  updateUserSoulContent,
};
export type {
  RechargeOrderRow,
  RechargePayType,
  RechargePaymentConfigRow,
  RechargeStatsRow,
};
let pool: pg.Pool;

export function getDbPool(): pg.Pool {
  return getSharedDbPool();
}

export function attachDatabase(): pg.Pool {
  if (!DATABASE_URL) throw new Error('缺少 DATABASE_URL 环境变量');
  pool = initDbPool(DATABASE_URL);
  return pool;
}

export async function initDatabase(): Promise<void> {
  attachDatabase();

  // 验证连接
  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
    // 无效手机号用户清理已改为一次性迁移（0071），由 runDatabaseMigrations 幂等执行，
    // 不再每次启动无条件重跑破坏性硬删除。
    await runDatabaseMigrations(client);
  } finally {
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  await closeDbPool();
}

/**
 * 验证 Postgres 连接可用。readiness probe 用，超时由调用方控制。
 */
export async function pingDatabase(): Promise<void> {
  await pool.query('SELECT 1');
}

export async function deleteUser(userId: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Payment settlement takes the same user-before-order lock order.
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
    await detachBillingAccount(client, userId);
    // Every memory row cascades from the user row deleted below.
    await beginBulkMemoryRemoval(client);
    // 删除用户作为订阅者 / 创作者 / 拥有者的全部关系数据
    await client.query(
      `DELETE FROM user_skill_subscriptions
       WHERE subscriber_id = $1
          OR skill_id IN (SELECT id FROM user_custom_skills WHERE user_id = $1)`,
      [userId],
    );
    await client.query('DELETE FROM skill_bundles WHERE user_id = $1', [
      userId,
    ]);
    await client.query('DELETE FROM user_memberships WHERE user_id = $1', [
      userId,
    ]);
    await client.query('DELETE FROM user_custom_skills WHERE user_id = $1', [
      userId,
    ]);

    // 站内 AI Chat 使用 web:{userId}，不再依赖 accounts 行。
    const webAccountId = `web:${userId}`;

    // 删除用户拥有的账号链路
    await client.query(
      `DELETE FROM conversation_logs
       WHERE account_id = $1
          OR account_id IN (SELECT id FROM accounts WHERE owner_id = $2)`,
      [webAccountId, userId],
    );
    await client.query(
      `DELETE FROM messages
       WHERE user_id = $1
          OR account_id = $2
          OR account_id IN (SELECT id FROM accounts WHERE owner_id = $1)`,
      [userId, webAccountId],
    );
    await client.query(
      `DELETE FROM chat_sessions
       WHERE user_id = $1
          OR account_id = $2
          OR account_id IN (SELECT id FROM accounts WHERE owner_id = $1)`,
      [userId, webAccountId],
    );
    await client.query('DELETE FROM daily_usage WHERE user_id = $1', [userId]);
    await client.query('DELETE FROM accounts WHERE owner_id = $1', [userId]);
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    // Historic benefit receipts lose their FK when the user cascades. Delete
    // identifying execution context after that, keeping the independent ledger.
    await client.query(
      `DELETE FROM agent_result_deliveries d USING agent_requests r
       WHERE d.request_id=r.request_id AND r.owner_user_id=$1`,
      [userId],
    );
    await client.query('DELETE FROM agent_requests WHERE owner_user_id=$1', [
      userId,
    ]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * 重置用户的所有消息数据。
 *
 * @param userId 需要重置数据的用户 ID。
 * @returns 被重置的账号 ID 列表。
 * @remarks 使用软删除（标记 deleted_at）而非物理删除，以满足审查要求。
 */
export async function resetUserData(userId: string): Promise<string[]> {
  const now = new Date().toISOString();
  const userAccounts = await getAccountsByUserId(userId);
  const accountIds = Array.from(
    new Set([...userAccounts.map((a) => a.id), `web:${userId}`]),
  );

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await beginBulkMemoryRemoval(client);

    await client.query(
      `UPDATE messages
       SET deleted_at = $1
       WHERE deleted_at IS NULL
         AND (
           user_id = $2
           OR account_id = ANY($3::text[])
         )`,
      [now, userId, accountIds],
    );
    await reconcileRemovedMemorySources(client, [userId]);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return accountIds;
}

// EOF — Persona 相关代码已删除
