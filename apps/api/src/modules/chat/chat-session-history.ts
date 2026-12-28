import {
  chartSummary,
  findChartVersion,
  sessionCharts,
} from '#infrastructure/repositories/chart-repository';
import { type OriginalBoardDto } from '@fateclaw/contracts/chat';
import { projectQuestionStatus } from './question-status.js';
import { activeRequest } from '#runtime/turns/queue';
import type {
  SessionBoardListResponseDto,
  SessionMessageListResponseDto,
  QueryProcessResponseDto,
} from '@fateclaw/contracts/chat';
import {
  actionTitle,
  toMessageDto,
  toSessionMessageListResponseDto,
} from '#contracts-adapter/chat-contract';
import { getRecentMessages, getSessionMessageById } from '#infrastructure/db';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { getOwnedSession } from './chat-session-access.js';

export async function getOwnedChatSessionMessages(
  userId: string,
  sessionId: string,
  limit: number,
  before?: string,
  beforeId?: string,
): Promise<ServiceResult<SessionMessageListResponseDto>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  const session = sessionResult.data;
  const processingRequestId = await activeRequest(session.id, userId);
  const messages = await getRecentMessages(
    userId,
    sessionId,
    limit,
    before,
    beforeId,
  );
  const page = toSessionMessageListResponseDto(
    messages,
    Boolean(processingRequestId),
    {
      processingRequestId,
    },
  );
  await projectQuestionStatus(session.id, page.messages);
  return ok(page);
}

export async function listOwnedChatSessionBoards(
  userId: string,
  sessionId: string,
  ids?: string[],
): Promise<ServiceResult<SessionBoardListResponseDto>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  return ok({
    boards: (await sessionCharts(userId, sessionId, undefined, { ids })).map(
      chartSummary,
    ),
  });
}

export async function getOwnedOriginalBoard(
  userId: string,
  versionId: string,
  sessionId?: string,
): Promise<ServiceResult<OriginalBoardDto>> {
  const version = await findChartVersion(userId, versionId, sessionId);
  if (!version) return fail(404, '原盘不可用');
  return ok({
    summary: chartSummary(version),
    entry: version.entry,
    parent_input: version.parent_input ?? undefined,
  });
}

export async function getOwnedChatSessionQueryProcessSource(
  userId: string,
  sessionId: string,
  messageId: string,
): Promise<ServiceResult<QueryProcessResponseDto>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) return fail(404, '消息不存在');

  const session = sessionResult.data;
  const message = await getSessionMessageById(userId, session.id, messageId);
  if (!message) {
    return fail(404, '消息不存在');
  }

  const { metadata, timestamp } = toMessageDto(message);
  const requestId = metadata?.request_id ?? null;
  if (
    !requestId ||
    message.role !== 'assistant' ||
    !['final', 'error'].includes(metadata?.kind ?? '')
  )
    return ok({ available: false, request_id: null, timeline: [] });
  const timeline: QueryProcessResponseDto['timeline'] = [];
  for (const item of metadata?.steps ?? []) {
    const tool = item.tool_name;
    if (!tool) continue;
    timeline.push({
      type:
        item.tool_status === 'failed'
          ? 'fallback'
          : tool === 'read' || tool === 'grep'
            ? 'read_section'
            : 'interpretation_start',
      timestamp: item.at ?? timestamp,
      title:
        actionTitle(tool) + (item.tool_status === 'failed' ? '未完成' : ''),
    });
  }
  const success = metadata?.kind === 'final';
  timeline.push({
    type: success ? 'completed' : 'fallback',
    timestamp,
    title: success ? '完成回复' : '回复已结束',
  });
  return ok({ available: true, request_id: requestId, timeline });
}
