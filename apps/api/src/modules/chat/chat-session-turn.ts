import { ModelUnavailableError } from '#modules/system/system-config';
import { DirectPaipanError } from './paipan-errors.js';
import { randomUUID } from 'node:crypto';
import type { ChatSessionSendResponseDto } from '@fateclaw/contracts/chat';
import type { SuccessResponse } from '@fateclaw/contracts/common';
import { logger } from '#infrastructure/logger';
import { MemoryError } from '#modules/memory/domain';
import { SessionBillingConflict } from '#modules/billing/session-billing';
import { cancelTurn } from '#runtime/turns/queue';
import { submitTurn } from '#runtime/turns/submit';
import { TurnRejected } from '#runtime/turns/failures';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { getOwnedSession } from './chat-session-access.js';
import type { NormalizedChatSessionMessageInput } from './pasted-board-input.js';

export interface OwnedChatSessionTurnOptions {
  reservedRequestId?: string;
  submission?: { id: string; hash: string };
}
export async function cancelOwnedChatSessionMessage(
  userId: string,
  sessionId: string,
  requestId?: string,
): Promise<ServiceResult<SuccessResponse>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  await cancelTurn(userId, sessionId, requestId);
  return ok({ success: true });
}

export async function sendOwnedChatSessionMessage(
  userId: string,
  sessionId: string,
  input: NormalizedChatSessionMessageInput,
  options: OwnedChatSessionTurnOptions = {},
): Promise<ServiceResult<ChatSessionSendResponseDto>> {
  const owner = await getOwnedSession(userId, sessionId);
  if (!owner.ok) return owner;
  const requestId = options.reservedRequestId ?? 'aichat-' + randomUUID();
  try {
    const sessionTitle = await submitTurn({
      ownerUserId: userId,
      sessionId,
      requestId,
      submission: options.submission,
      input,
    });
    return ok({
      text: '',
      accepted: true,
      request_id: requestId,
      session_title: sessionTitle,
    });
  } catch (error) {
    if (error instanceof ModelUnavailableError) return fail(503, error.message);
    if (error instanceof MemoryError || error instanceof DirectPaipanError)
      return fail(error.statusCode, error.message);
    if (error instanceof SessionBillingConflict)
      return fail(409, error.message);
    if (error instanceof TurnRejected)
      return fail(
        error.reason === 'insufficient_balance' ? 402 : 409,
        error.message,
      );
    logger.warn(
      { requestId, sessionId, code: (error as { code?: string }).code },
      '本轮消息未能入队',
    );
    return fail(502, '消息暂未确认，请保留输入，稍后重试。');
  }
}
