import type { ProfileSoulDto } from '@fateclaw/contracts/profile';
import {
  userTurnPermissions,
  userProfile,
  updateUserSoulContent,
  updateUserSoulEditEnabled,
  soulHash,
} from '#infrastructure/repositories/users-repository';
import { fail, ok, type ServiceResult } from '#shared/service-result';
const MAX_SOUL_CHARS = 50_000;
const SOUL_TOO_LONG = '固定资料不能超过 50000 字符';

export async function getTurnPermissions(userId: string) {
  const permissions = await userTurnPermissions(userId);
  return permissions ? ok(permissions) : fail(404, '用户不存在');
}

export async function getOwnedUserSoulContent(
  userId: string,
): Promise<ServiceResult<ProfileSoulDto>> {
  const profile = await userProfile(userId);
  if (!profile) return fail(404, '用户不存在');
  return ok({
    content: profile.soul_content,
    edit_enabled: profile.soul_edit_enabled,
    sha256: soulHash(profile.soul_content),
  });
}

export async function updateOwnedUserSoulContent(
  userId: string,
  content: string,
  baseHash: string,
): Promise<ServiceResult<{ success: true; sha256: string }>> {
  if (content.length > MAX_SOUL_CHARS) return fail(400, SOUL_TOO_LONG);
  const sha256 = await updateUserSoulContent(userId, content, baseHash);
  if (!sha256) return fail(409, '固定资料已变化，请重新读取后修改');
  return ok({ success: true, sha256 });
}

export async function updateOwnedUserSoulEditEnabled(
  userId: string,
  editEnabled: boolean,
): Promise<ServiceResult<{ success: true }>> {
  if (!(await updateUserSoulEditEnabled(userId, editEnabled)))
    return fail(404, '用户不存在');
  return ok({ success: true });
}
