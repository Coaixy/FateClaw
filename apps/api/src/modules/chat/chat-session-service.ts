import crypto from 'node:crypto';
import type {
  ChatSessionDto,
  SharedChatSessionDto,
} from '@fateclaw/contracts/chat';
import type { SuccessResponse } from '@fateclaw/contracts/common';
import { toChatSessionDto } from '#contracts-adapter/chat-contract';
import {
  archiveChatSession,
  createChatSession,
  getArchivedChatSessionsByUserId,
  getChatSessionsByUserId,
  restoreArchivedChatSession,
  updateChatSessionTitle,
} from '#infrastructure/db';
import { normalizeOwnedChatSessionTitle } from '#shared/chat-session-title-policy';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { getOwnedSession } from './chat-session-access.js';

export {
  getOwnedChatSessionMessages,
  getOwnedChatSessionQueryProcessSource,
  getOwnedOriginalBoard,
  listOwnedChatSessionBoards,
} from './chat-session-history.js';
export {
  cancelOwnedChatSessionMessage,
  sendOwnedChatSessionMessage,
  type OwnedChatSessionTurnOptions,
} from './chat-session-turn.js';

export { shareOwnedChatSessionForUser } from './scoped-shares.js';
import { readScopedShare } from './scoped-shares.js';

export async function listChatSessionsForOwnedUser(
  userId: string,
): Promise<ServiceResult<ChatSessionDto[]>> {
  const sessions = await getChatSessionsByUserId(userId);
  return ok(sessions.map(toChatSessionDto));
}

export async function listArchivedChatSessionsForOwnedUser(
  userId: string,
): Promise<ServiceResult<ChatSessionDto[]>> {
  const sessions = await getArchivedChatSessionsByUserId(userId);
  return ok(sessions.map(toChatSessionDto));
}

export function sessionIdForSubmission(
  userId: string,
  submissionId: string,
  temporary: boolean,
) {
  const nonce = crypto
    .createHash('sha256')
    .update(JSON.stringify([userId, submissionId.toLowerCase(), temporary]))
    .digest('hex');
  return 'session-' + nonce;
}

export async function findCreatedSession(
  userId: string,
  submissionId: string,
  temporary: boolean,
) {
  const found = await getOwnedSession(
    userId,
    sessionIdForSubmission(userId, submissionId, temporary),
  );
  return found.ok ? ok(toChatSessionDto(found.data)) : found;
}

export async function createChatSessionForOwnedUser(
  userId: string,
  title: string,
  options: { temporary?: boolean; submissionId?: string } = {},
): Promise<ServiceResult<ChatSessionDto>> {
  const id = options.submissionId
    ? sessionIdForSubmission(
        userId,
        options.submissionId,
        Boolean(options.temporary),
      )
    : 'session-' + crypto.randomUUID();
  const normalizedTitle = normalizeOwnedChatSessionTitle(title);
  const session = await createChatSession({
    id,
    userId,
    title: normalizedTitle,
    temporary: options.temporary,
    reuse: Boolean(options.submissionId),
  });
  if (!session) return fail(409, '该对话已经归档');
  return ok(toChatSessionDto(session));
}

export async function renameOwnedChatSession(
  userId: string,
  sessionId: string,
  title: string,
): Promise<ServiceResult<SuccessResponse>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  await updateChatSessionTitle(userId, sessionResult.data.id, title);
  return ok({ success: true });
}

export async function archiveOwnedChatSession(
  userId: string,
  sessionId: string,
): Promise<ServiceResult<SuccessResponse>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  if (!(await archiveChatSession(userId, sessionResult.data.id)))
    return fail(409, '请等当前回复结束后再归档。');
  return ok({ success: true });
}

export async function restoreOwnedArchivedChatSession(
  userId: string,
  sessionId: string,
): Promise<ServiceResult<ChatSessionDto>> {
  const session = await restoreArchivedChatSession({ userId, sessionId });
  if (!session) {
    return fail(404, '归档会话不存在');
  }
  return ok(toChatSessionDto(session));
}

export async function getSharedChatSessionByShareToken(
  token: string,
): Promise<ServiceResult<SharedChatSessionDto>> {
  const normalizedToken = token.trim();
  if (!normalizedToken) {
    return fail(400, '分享链接无效');
  }

  if (normalizedToken.startsWith('v2_') && normalizedToken.length > 24)
    return readScopedShare(normalizedToken);
  return fail(404, '分享链接不存在或已失效');
}
