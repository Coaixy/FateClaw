import { validStoredReceipt } from './chart-receipt.js';
import { isDeepStrictEqual } from 'node:util';
import { getOwnedOriginalBoard } from './chat-session-history.js';
import { randomUUID } from 'node:crypto';

import type {
  PaipanCatalogItemDto,
  PaipanCommitRequestDto,
  PaipanCommitResponseDto,
  PaipanPreviewResponseDto,
  SkillContextEntryDto,
} from '@fateclaw/contracts/chat';

import { getChatSession } from '#infrastructure/db';
import {
  appendDirectPaipanToSession,
  createDirectPaipanFromPreview,
  findDirectPaipanCommit,
  type DirectPaipanMessages,
  type DirectPaipanWriteResult,
  type StoredDirectPaipan,
} from '#infrastructure/repositories/direct-paipan-repository';
import { logger } from '#infrastructure/logger';
import { getRedis } from '#infrastructure/redis';
import {
  toChatSessionDto,
  toMessageDto,
} from '#contracts-adapter/chat-contract';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import type { ChatSession, NewMessage } from '#shared/types';
import { applyClientProfilePrefill } from './client-profile-service.js';
import {
  DirectPaipanError,
  executeDirectPaipan,
  listDirectPaipanCatalog,
} from './paipan-runtime.js';
import {
  getWebChatRuntimeId,
  WEB_CHAT_ASSISTANT_NAME,
  WEB_CHAT_USER_NAME,
} from './web-chat-runtime.js';

const PAIPAN_PREVIEW_TTL_MS = 30 * 60 * 1000;
const PREVIEW_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREVIEW_EXPIRED_MESSAGE = '预览结果已失效，请重新排盘';

interface DirectPaipanPreviewRecord {
  revisionSessionId?: string;
  previewId: string;
  userId: string | null;
  runtimeId: string;
  skill: string;
  requestSummary: string;
  sessionTitle: string;
  skillContextEntry: SkillContextEntryDto;
  clientId: string | null;
  createdAt: string;
  expiresAt: string;
}

async function verifyOwnedSession(
  userId: string,
  sessionId: string,
): Promise<ServiceResult<ChatSession>> {
  const session = await getChatSession(sessionId);
  if (!session) {
    return fail(404, '会话不存在');
  }

  if (session.user_id !== userId) {
    return fail(403, '无权访问该会话');
  }

  return ok(session);
}

function buildDirectPaipanMessages(args: {
  userId: string;
  runtimeId: string;
  sessionId: string;
  requestSummary: string;
  skillContextEntry: SkillContextEntryDto;
}): DirectPaipanMessages {
  const now = new Date().toISOString();
  const title =
    args.skillContextEntry.artifactTitle || args.skillContextEntry.skill;
  const resultText = `已生成${title}。你可以直接提问，后续未切换主题时会参考此盘面。`;
  return {
    requestMessage: {
      id: `paipan-req-${randomUUID()}`,
      account_id: args.runtimeId,
      user_id: args.userId,
      sender: args.userId,
      sender_name: WEB_CHAT_USER_NAME,
      content: args.requestSummary,
      timestamp: now,
      is_from_me: false,
      is_bot_message: false,
      session_id: args.sessionId,
      metadata: {
        kind: 'board_request',
        workflow: 'direct_paipan',
        board_skill: args.skillContextEntry.skill,
      },
    },
    resultMessage: {
      id: `paipan-res-${randomUUID()}`,
      account_id: args.runtimeId,
      user_id: args.userId,
      sender: args.runtimeId,
      sender_name: WEB_CHAT_ASSISTANT_NAME,
      content: resultText,
      timestamp: now,
      is_from_me: true,
      is_bot_message: true,
      session_id: args.sessionId,
      tool_context: JSON.stringify([args.skillContextEntry]),
      metadata: {
        kind: 'board_result',
        workflow: 'direct_paipan',
        board_skill: args.skillContextEntry.skill,
      },
    },
  };
}

function mapDirectPaipanError(error: unknown): ServiceResult<never> {
  if (error instanceof DirectPaipanError) {
    return fail(error.statusCode, error.message);
  }
  logger.error({ err: error }, '纯排盘执行失败');
  return fail(500, '排盘服务暂时不可用，请稍后重试');
}

async function storeDirectPaipanPreviewRecord(
  record: DirectPaipanPreviewRecord,
): Promise<void> {
  await getRedis().set(
    `direct-paipan:preview:${record.previewId}`,
    JSON.stringify(record),
    'PX',
    PAIPAN_PREVIEW_TTL_MS,
  );
}

async function loadDirectPaipanPreviewRecord(
  previewId: string,
): Promise<DirectPaipanPreviewRecord | null> {
  const raw = await getRedis().get(`direct-paipan:preview:${previewId}`);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as DirectPaipanPreviewRecord;
    if (
      parsed.previewId !== previewId ||
      (parsed.userId !== null && typeof parsed.userId !== 'string') ||
      typeof parsed.runtimeId !== 'string' ||
      typeof parsed.skill !== 'string' ||
      typeof parsed.requestSummary !== 'string' ||
      typeof parsed.sessionTitle !== 'string' ||
      !parsed.skillContextEntry ||
      typeof parsed.skillContextEntry !== 'object' ||
      typeof parsed.createdAt !== 'string' ||
      typeof parsed.expiresAt !== 'string'
    ) {
      return null;
    }
    return { ...parsed, clientId: parsed.clientId ?? null };
  } catch {
    return null;
  }
}

function toCommitResponse(saved: StoredDirectPaipan): PaipanCommitResponseDto {
  const messageDto = (message: NewMessage) =>
    toMessageDto({
      ...message,
      timestamp: new Date(message.timestamp).toISOString(),
    });
  return {
    session: toChatSessionDto({
      ...saved.session,
      created_at: new Date(saved.session.created_at).toISOString(),
      updated_at: new Date(saved.session.updated_at).toISOString(),
    }),
    requestMessage: messageDto(saved.requestMessage),
    resultMessage: messageDto(saved.resultMessage),
  };
}

function previewCommitResponse(
  result: DirectPaipanWriteResult | undefined,
): ServiceResult<PaipanCommitResponseDto> {
  if (result?.status === 'saved') return ok(toCommitResponse(result.data));
  if (result?.status === 'forbidden') return fail(403, '无权提交该预览结果');
  return fail(410, PREVIEW_EXPIRED_MESSAGE);
}

export async function listDirectPaipanCatalogForOwnedUser(
  userId?: string,
): Promise<ServiceResult<PaipanCatalogItemDto[]>> {
  const catalog = await listDirectPaipanCatalog(userId);
  return ok(catalog);
}

export async function previewDirectPaipanForOwnedUser(args: {
  revisionOf?: { sessionId: string; messageId: string };
  userId?: string;
  skill: string;
  input: Record<string, unknown>;
  clientId?: string;
}): Promise<ServiceResult<PaipanPreviewResponseDto>> {
  const acceptedAt = new Date();
  let parent: SkillContextEntryDto | undefined;
  if (args.revisionOf !== undefined) {
    const ref = args.revisionOf;
    if (
      !args.userId ||
      !ref ||
      typeof ref.sessionId !== 'string' ||
      typeof ref.messageId !== 'string' ||
      !ref.sessionId ||
      !ref.messageId
    )
      return fail(400, '请先选择当前会话的原盘');
    const result = await getOwnedOriginalBoard(
      args.userId,
      ref.sessionId,
      ref.messageId,
    );
    if (!result.ok || result.data.entry.skill !== args.skill)
      return fail(404, '找不到同一术数的原盘');
    parent = result.data.entry;
  }
  const runtimeId = args.userId
    ? getWebChatRuntimeId(args.userId)
    : getWebChatRuntimeId('public-preview');

  const effectiveClientId = args.userId ? args.clientId : undefined;
  const effectiveInput = effectiveClientId
    ? await applyClientProfilePrefill(
        args.userId as string,
        effectiveClientId,
        args.input,
      )
    : args.input;

  try {
    const execution = await executeDirectPaipan({
      acceptedAt,
      accountId: runtimeId,
      userId: args.userId,
      skillDir: args.skill,
      input: effectiveInput,
    });
    if (parent && args.revisionOf) {
      const previous = parent.chartInput ?? {},
        next = execution.skillContextEntry.chartInput ?? {};
      const changed = [
        ...new Set([...Object.keys(previous), ...Object.keys(next)]),
      ]
        .filter((k) => !isDeepStrictEqual(previous[k], next[k]))
        .sort();
      if (!changed.length) return fail(400, '参数没有变化，可直接使用原盘。');
      const parentId = args.revisionOf.messageId;
      execution.skillContextEntry.revision = {
        parentId,
        rootId: parent.revision?.rootId ?? parentId,
        generation: (parent.revision?.generation ?? 1) + 1,
        changed,
      };
    }
    const previewId = randomUUID();
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + PAIPAN_PREVIEW_TTL_MS,
    ).toISOString();

    await storeDirectPaipanPreviewRecord({
      revisionSessionId: args.revisionOf?.sessionId,
      previewId,
      userId: args.userId ?? null,
      runtimeId,
      skill: execution.skill.dir,
      requestSummary: execution.requestSummary,
      sessionTitle: execution.sessionTitle,
      skillContextEntry: execution.skillContextEntry,
      clientId: effectiveClientId ?? null,
      createdAt,
      expiresAt,
    });

    logger.info(
      {
        userId: args.userId ?? null,
        accountId: runtimeId,
        skill: execution.skill.dir,
        workflow: 'direct_paipan_preview',
      },
      '纯排盘预览完成',
    );

    return ok({
      previewId,
      skillContextEntry: execution.skillContextEntry,
      expiresAt,
    });
  } catch (error) {
    return mapDirectPaipanError(error);
  }
}

async function commitStoredPreview(
  userId: string,
  previewId: string,
  clientId: string | undefined,
  destination?: string,
): Promise<ServiceResult<PaipanCommitResponseDto>> {
  if (!PREVIEW_ID_PATTERN.test(previewId))
    return fail(410, PREVIEW_EXPIRED_MESSAGE);

  const existing = await findDirectPaipanCommit(
    previewId,
    userId,
    undefined,
    destination,
  );
  if (existing) return previewCommitResponse(existing);

  const preview = await loadDirectPaipanPreviewRecord(previewId);
  if (!preview) {
    return previewCommitResponse(
      await findDirectPaipanCommit(previewId, userId, undefined, destination),
    );
  }
  if (!validStoredReceipt(preview.skillContextEntry))
    return fail(409, '预览内容已变化，请重新排盘。');
  if (preview.userId && preview.userId !== userId)
    return fail(403, '无权提交该预览结果');

  const revision = preview.skillContextEntry.revision;
  if (revision) {
    if (!destination || destination !== preview.revisionSessionId)
      return fail(409, '请在原会话保存修改后的盘面');
    const result = await getOwnedOriginalBoard(
      userId,
      destination,
      revision.parentId,
    );
    if (!result.ok || result.data.entry.skill !== preview.skill)
      return fail(404, '原盘不可用');
  }
  const accountId = preview.userId
    ? preview.runtimeId
    : getWebChatRuntimeId(userId);
  const sessionId = destination ?? `session-${randomUUID()}`;
  const messages = buildDirectPaipanMessages({
    userId,
    runtimeId: accountId,
    sessionId,
    requestSummary: preview.requestSummary,
    skillContextEntry: preview.skillContextEntry,
  });
  const result = destination
    ? await appendDirectPaipanToSession({
        parentId: revision?.parentId,
        previewId,
        sessionId,
        accountId,
        userId,
        messages,
      })
    : await createDirectPaipanFromPreview({
        previewId,
        session: {
          id: sessionId,
          accountId,
          userId,
          title: preview.sessionTitle,
          clientId: preview.clientId ?? clientId,
          modelPoolKey: 'official',
        },
        messages,
      });
  if (result.status !== 'saved') return previewCommitResponse(result);

  try {
    await getRedis().del(`direct-paipan:preview:${previewId}`);
  } catch {
    logger.warn({ sessionId: result.data.session.id }, '排盘预览缓存清理失败');
  }
  logger.info(
    {
      userId,
      accountId,
      sessionId: result.data.session.id,
      skill: preview.skill,
      workflow: 'direct_paipan_commit',
    },
    '纯排盘预览已写入会话',
  );
  return ok(toCommitResponse(result.data));
}

export async function commitDirectPaipanForOwnedUser(
  userId: string,
  request: PaipanCommitRequestDto,
  clientId?: string,
): Promise<ServiceResult<PaipanCommitResponseDto>> {
  if (request.target === 'new_session_from_preview') {
    if (typeof request.previewId !== 'string' || !request.previewId) {
      return fail(400, '缺少 previewId');
    }
    try {
      return await commitStoredPreview(userId, request.previewId, clientId);
    } catch (error) {
      return mapDirectPaipanError(error);
    }
  }

  if (request.target !== 'current_session') {
    return fail(400, '非法 target');
  }

  if (!request.sessionId) {
    return fail(400, '缺少 sessionId');
  }
  if (request.previewId !== undefined) {
    if (
      typeof request.previewId !== 'string' ||
      !request.previewId ||
      request.input !== undefined ||
      request.skill !== undefined
    )
      return fail(400, '预览与重新排盘参数不能同时提交');
    try {
      return await commitStoredPreview(
        userId,
        request.previewId,
        undefined,
        request.sessionId,
      );
    } catch (error) {
      return mapDirectPaipanError(error);
    }
  }
  if (!request.skill) {
    return fail(400, '缺少 skill');
  }
  if (
    !request.input ||
    typeof request.input !== 'object' ||
    Array.isArray(request.input)
  ) {
    return fail(400, '缺少有效的 input');
  }

  const acceptedAt = new Date();
  const sessionResult = await verifyOwnedSession(userId, request.sessionId);
  if (!sessionResult.ok) {
    return sessionResult;
  }

  try {
    const prefillClientId =
      clientId ?? sessionResult.data.client_id ?? undefined;
    const effectiveInput = prefillClientId
      ? await applyClientProfilePrefill(userId, prefillClientId, request.input)
      : request.input;
    const execution = await executeDirectPaipan({
      acceptedAt,
      accountId: sessionResult.data.account_id,
      userId,
      skillDir: request.skill,
      input: effectiveInput,
    });

    const appended = await appendDirectPaipanToSession({
      userId,
      accountId: sessionResult.data.account_id,
      sessionId: sessionResult.data.id,
      messages: buildDirectPaipanMessages({
        userId,
        runtimeId: sessionResult.data.account_id,
        sessionId: sessionResult.data.id,
        requestSummary: execution.requestSummary,
        skillContextEntry: execution.skillContextEntry,
      }),
    });
    if (appended.status === 'missing') return fail(404, '会话不存在');
    if (appended.status === 'forbidden') return fail(403, '无权访问该会话');

    logger.info(
      {
        userId,
        accountId: sessionResult.data.account_id,
        sessionId: sessionResult.data.id,
        skill: execution.skill.dir,
        workflow: 'direct_paipan_commit',
      },
      '纯排盘结果已插入当前会话',
    );

    return ok(toCommitResponse(appended.data));
  } catch (error) {
    return mapDirectPaipanError(error);
  }
}
