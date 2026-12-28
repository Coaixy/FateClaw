import type {
  ProfileSoulDto,
  TurnPermissionsDto,
} from '@fateclaw/contracts/profile';
import type { SuccessResponse } from '@fateclaw/contracts/common';

import { requestJson } from '@/lib/http/client';

export type ProfileSoul = ProfileSoulDto;
export type SoulSaveResult = SuccessResponse & { sha256: string };

export const profileApi = {
  turnPermissions: (signal?: AbortSignal) =>
    requestJson<TurnPermissionsDto>('/api/profile/turn-permissions', {
      signal,
      timeoutMs: 15_000,
    }),
  getUserSoul: (signal?: AbortSignal) =>
    requestJson<ProfileSoul>('/api/profile/soul', {
      signal,
      timeoutMs: 15_000,
    }),
  updateUserSoul: (content: string, baseHash: string, signal?: AbortSignal) =>
    requestJson<SoulSaveResult>('/api/profile/soul', {
      method: 'PUT',
      signal,
      timeoutMs: 15_000,
      body: JSON.stringify({
        content,
        base_hash: baseHash,
      }),
    }),
  updateUserSoulEditEnabled: (editEnabled: boolean, signal?: AbortSignal) =>
    requestJson<SuccessResponse>('/api/profile/soul/edit-enabled', {
      method: 'PUT',
      signal,
      timeoutMs: 15_000,
      body: JSON.stringify({ edit_enabled: editEnabled }),
    }),
};
