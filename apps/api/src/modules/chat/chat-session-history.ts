import { boardIdentity, type OriginalBoardDto } from '@fateclaw/contracts/chat';
import { parseStoredSkillContext } from './active-board-context.js';
import { projectQuestionStatus } from './question-status.js';
import { prepareMemoryAdmissionScope } from '#modules/memory/repository';
import { filterSessionContextMessages } from './session-context-access.js';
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
import {
  getRecentMessages,
  getSessionMessageById,
  getSessionMessagesWithToolContext,
} from '#infrastructure/db';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { buildSessionBoardContexts } from './active-board-context.js';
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
    session.account_id,
    limit,
    before,
    undefined,
    session.id,
    beforeId,
  );
  const page = toSessionMessageListResponseDto(
    messages,
    Boolean(processingRequestId),
    {
      processingRequestId,
      continuationBlocked: false,
    },
  );
  await projectQuestionStatus(session.id, page.messages);
  return ok(page);
}

export async function listOwnedChatSessionBoards(
  userId: string,
  sessionId: string,
): Promise<ServiceResult<SessionBoardListResponseDto>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  const session = sessionResult.data;
  const scope = await prepareMemoryAdmissionScope({
    ownerUserId: userId,
    sessionId: session.id,
  });
  const messages = await filterSessionContextMessages({
    scope,
    sessionId: session.id,
    accountId: session.account_id,
    forInference: true,
    messages: await getSessionMessagesWithToolContext(
      session.account_id,
      session.id,
    ),
  });
  const seenMessageIds = new Set<string>();
  const boards = buildSessionBoardContexts(messages).flatMap((board) => {
    if (seenMessageIds.has(board.sourceMessageId)) return [];
    seenMessageIds.add(board.sourceMessageId);
    return [
      {
        source_message_id: board.sourceMessageId,
        ...(board.generation ? { generation: board.generation } : {}),
        skill: board.skill,
        ...boardIdentity(board.skill, board.artifactData, board.artifactTitle),
        ...(board.createdAt ? { created_at: board.createdAt } : {}),
      },
    ];
  });

  return ok({ boards });
}

export async function getOwnedOriginalBoard(
  userId: string,
  sessionId: string,
  messageId: string,
): Promise<ServiceResult<OriginalBoardDto>> {
  const result = await getOwnedSession(userId, sessionId);
  if (!result.ok) return fail(404, '原盘不可用');
  const session = result.data;
  const row = await getSessionMessageById(
    session.account_id,
    session.id,
    messageId,
  );
  if (!row) return fail(404, '原盘不可用');
  const scope = await prepareMemoryAdmissionScope({
    ownerUserId: userId,
    sessionId,
  });
  const visible = await filterSessionContextMessages({
    scope,
    sessionId,
    accountId: session.account_id,
    forInference: true,
    messages: [row],
  });
  const board = buildSessionBoardContexts(visible)[0];
  if (!board) return fail(404, '原盘不可用');
  const entry = parseStoredSkillContext(row.tool_context).find(
    (item) => item.skill === board.skill,
  );
  if (!entry) return fail(404, '原盘不可用');
  let parentInput: Record<string, unknown> | undefined;
  if (entry.revision?.parentId) {
    const parent = await getSessionMessageById(
      session.account_id,
      session.id,
      entry.revision.parentId,
    );
    if (
      parent &&
      (
        await filterSessionContextMessages({
          scope,
          sessionId,
          accountId: session.account_id,
          forInference: true,
          messages: [parent],
        })
      ).length
    )
      parentInput = parseStoredSkillContext(parent.tool_context).find(
        (x) => x.skill === entry.skill,
      )?.chartInput;
  }
  return ok({
    parent_input: parentInput,
    summary: {
      generation: board.generation,
      source_message_id: messageId,
      skill: board.skill,
      ...boardIdentity(board.skill, board.artifactData, board.artifactTitle),
      created_at: board.createdAt,
    },
    entry: { ...entry, output: board.promptText },
  });
}

export async function getOwnedChatSessionQueryProcessSource(
  userId: string,
  sessionId: string,
  messageId: string,
): Promise<ServiceResult<QueryProcessResponseDto>> {
  const sessionResult = await getOwnedSession(userId, sessionId);
  // Like the turn snapshot, this read never confirms another user's message.
  if (!sessionResult.ok) return fail(404, '消息不存在');

  const session = sessionResult.data;
  const message = await getSessionMessageById(
    session.account_id,
    session.id,
    messageId,
  );
  if (!message) {
    return fail(404, '消息不存在');
  }

  const { metadata, timestamp } = toMessageDto(message);
  const requestId = metadata?.request_id ?? null;
  if (
    !requestId ||
    !message.is_bot_message ||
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
