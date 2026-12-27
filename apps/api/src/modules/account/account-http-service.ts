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
