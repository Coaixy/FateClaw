/**
 * 账号 HTTP 场景服务层。
 *
 * 负责账号归属校验与固定资料，
 * 让 route 只保留请求解析和响应映射。
 */

import type { AccountDto, AccountSoulDto } from '@fateclaw/contracts/account';
import {
  deleteAccount,
  getAccount,
  getUserById,
  getAccountsByUserId,
  getUserSoulEditEnabled,
  getUserSoulContent,
  updateSoulContent,
  updateUserSoulContent,
  updateUserSoulEditEnabled,
} from '#infrastructure/db';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import {
  toAccountDto,
  toAccountSoulDto,
} from '#contracts-adapter/account-contract';

const MAX_SOUL_CHARS = 50_000;
const SOUL_TOO_LONG = '固定资料不能超过 50000 字符';

export async function listSafeAccountsForUser(
  userId: string,
): Promise<AccountDto[]> {
  const accounts = await getAccountsByUserId(userId);
  return accounts.map(toAccountDto);
}

export async function getSafeOwnedAccount(
  userId: string,
  accountId: string,
): Promise<AccountDto | null> {
  const account = await getAccount(accountId);
  if (!account || account.owner_id !== userId) {
    return null;
  }
  return toAccountDto(account);
}

export async function getOwnedSoulContent(
  userId: string,
  accountId: string,
): Promise<ServiceResult<AccountSoulDto>> {
  const account = await getAccount(accountId);
  if (!account || account.owner_id !== userId) {
    return fail(404, '账号不存在');
  }
  return getOwnedUserSoulContent(userId);
}

/**
 * 读取当前用户的用户级 Soul 自定义人格。
 *
 * 这份配置不依赖微信账号，站内 AI Chat 会优先注入它。
 */
export async function getOwnedUserSoulContent(
  userId: string,
): Promise<ServiceResult<AccountSoulDto>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  const content = await getUserSoulContent(user.id);
  const editEnabled = await getUserSoulEditEnabled(user.id);
  return ok(toAccountSoulDto(content, editEnabled));
}

export async function updateOwnedSoulContent(
  userId: string,
  accountId: string,
  content: string,
): Promise<ServiceResult<{ success: true }>> {
  const account = await getAccount(accountId);
  if (!account || account.owner_id !== userId) {
    return fail(404, '账号不存在');
  }
  if (content.length > MAX_SOUL_CHARS) return fail(400, SOUL_TOO_LONG);
  await updateUserSoulContent(userId, content);
  return ok({ success: true });
}

/**
 * 更新当前用户的用户级 Soul 自定义人格。
 *
 * 保存后新的站内 AI Chat 请求会在获得本人授权后读取这份内容。
 */
export async function updateOwnedUserSoulContent(
  userId: string,
  content: string,
  editEnabled?: boolean,
  baseHash?: string,
): Promise<ServiceResult<{ success: true; sha256: string }>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  if (content.length > MAX_SOUL_CHARS) return fail(400, SOUL_TOO_LONG);
  const sha256 = await updateUserSoulContent(user.id, content, {
    editEnabled,
    baseHash,
  });
  if (!sha256) return fail(409, '固定资料已变化，请重新读取后修改');
  return ok({ success: true, sha256 });
}

/**
 * 更新当前用户是否允许 Pi 在对话中编辑 Soul。
 *
 * 关闭后运行时不会注册 edit_soul，避免模型在对话中写入长期记忆。
 */
export async function updateOwnedUserSoulEditEnabled(
  userId: string,
  editEnabled: boolean,
): Promise<ServiceResult<{ success: true }>> {
  const user = await getUserById(userId);
  if (!user) {
    return fail(404, '用户不存在');
  }
  await updateUserSoulEditEnabled(user.id, editEnabled);
  return ok({ success: true });
}

export async function deleteOwnedAccountAndRuntime(
  userId: string,
  accountId: string,
): Promise<ServiceResult<{ success: true }>> {
  const account = await getAccount(accountId);
  if (!account || account.owner_id !== userId) {
    return fail(404, '账号不存在');
  }
  await updateSoulContent(account.id, '');
  await deleteAccount(account.id);

  return ok({ success: true });
}
