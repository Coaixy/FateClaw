import type { MessageDto } from '@fateclaw/contracts/chat';

import { getAccountsByUserId, getRecentMessages } from '#infrastructure/db';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { toMessageDto } from '#contracts-adapter/chat-contract';

export async function listMessagesForOwnedAccount(
  userId: string,
  accountId: string,
  limit: number,
  before?: string,
): Promise<ServiceResult<MessageDto[]>> {
  const accounts = await getAccountsByUserId(userId);
  const owns = accounts.some((account) => account.id === accountId);
  if (!owns) {
    return fail(403, '无权访问该账号的消息');
  }

  const messages = await getRecentMessages(accountId, limit, before);
  return ok(messages.map(toMessageDto));
}
