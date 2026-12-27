import type { AccountDto, AccountSoulDto } from '@fateclaw/contracts/account';
import { createHash } from 'node:crypto';

import type { Account } from '#shared/types';

export function toAccountDto(account: Account): AccountDto {
  return {
    id: account.id,
    user_id: account.user_id,
    name: account.name,
    base_url: account.base_url,
    enabled: account.enabled,
    created_at: account.created_at,
    owner_id: account.owner_id,
  };
}

export function toAccountSoulDto(
  content: string,
  editEnabled = true,
): AccountSoulDto {
  return {
    content,
    edit_enabled: editEnabled,
    sha256: createHash('sha256').update(content, 'utf8').digest('hex'),
  };
}
