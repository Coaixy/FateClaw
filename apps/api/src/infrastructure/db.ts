import { detachBillingAccount } from '#infrastructure/repositories/account-closure';
import pg from 'pg';

import { DATABASE_URL } from './config.js';
import {
  closeDbPool,
  getDbPool as getSharedDbPool,
  initDbPool,
} from './db-pool.js';
import { initializeSchema } from '#infrastructure/schema/bootstrap';
import { beginBulkMemoryRemoval } from '#modules/memory/repository';
import {
  getAdminGlobalStats,
  getChatSessionsForAdmin,
  getSiteSkill,
  listSiteSkills,
  getMessagesForAdmin,
} from '#infrastructure/repositories/admin-repository';
import {
  adjustUserPurchasedBalance,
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
  listRechargeOrdersForAdmin,
  listRechargeOrdersByUserId,
  listWalletTransactionsForAdmin,
  markRechargeOrderFailed,
  markRechargeOrderPaymentCreated,
  settleRechargeOrderPaid,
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
  getChatSessionsByUserId,
  getRecentMessages,
  getSessionMessagesForAdmin,
  getSessionMessageById,
  resetUserMessages,
  restoreArchivedChatSession,
  storeMessage,
  touchChatSession,
  updateChatSessionTitle,
} from '#infrastructure/repositories/chat-repository';
import {
  createConfigAuditLog,
  getPlatformModelSettings,
  getPlatformModelRuntimeSettings,
  savePlatformModelConfig,
} from '#infrastructure/repositories/config-repository';
import {
  deleteTurnLogsForUser,
  getConversationLogSummaries,
} from '#infrastructure/repositories/conversation-log-repository';
import {
  createUser,
  createUserUsing,
  listUsersPageForAdmin,
  getUserById,
  getUserByPhone,
  updateUserPasswordHash,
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
  createChatSession,
  createConfigAuditLog,
  createUser,
  createUserUsing,
  deleteTurnLogsForUser,
  getAdminGlobalStats,
  getAllSkillGlobalConfigs,
  getArchivedChatSessionsByUserId,
  getChatSession,
  getChatSessionByIdForAdmin,
  getChatSessionsByUserId,
  getChatSessionsForAdmin,
  getConversationLogSummaries,
  getSiteSkill,
  listSiteSkills,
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
  getSessionMessagesForAdmin,
  getPlatformModelSettings,
  getPlatformModelRuntimeSettings,
  getUserById,
  getUserByPhone,
  getVisibleWalletTransactionsByUserId,
  getWalletTransactionsByUserId,
  grantBonusBalance,
  insertRechargeOrder,
  listRechargeOrdersForAdmin,
  listRechargeOrdersByUserId,
  listWalletTransactionsForAdmin,
  listUsersPageForAdmin,
  markRechargeOrderFailed,
  markRechargeOrderPaymentCreated,
  resetUserMessages,
  restoreArchivedChatSession,
  savePlatformModelConfig,
  seedOfficialSkills,
  setSkillGlobalEnabled,
  settleRechargeOrderPaid,
  storeMessage,
  touchChatSession,
  updateChatSessionTitle,
  updateRechargePaymentConfig,
  updateUserPasswordHash,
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

export function attachDatabase(readOnly = false): pg.Pool {
  if (!DATABASE_URL) throw new Error('缺少 DATABASE_URL 环境变量');
  pool = initDbPool(DATABASE_URL, readOnly);
  return pool;
}

export async function initDatabase(): Promise<void> {
  attachDatabase();

  const client = await pool.connect();
  try {
    await client.query('SELECT 1');
    await initializeSchema(client);
  } finally {
    client.release();
  }
}

export async function closeDatabase(): Promise<void> {
  await closeDbPool();
}

export async function pingDatabase(): Promise<void> {
  await pool.query('SELECT 1');
}

export async function deleteUser(userId: string): Promise<void> {
  const db = getDbPool();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId]);
    await detachBillingAccount(client, userId);
    await beginBulkMemoryRemoval(client);
    await client.query('DELETE FROM daily_usage WHERE user_id=$1', [userId]);
    await client.query('DELETE FROM users WHERE id=$1', [userId]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
