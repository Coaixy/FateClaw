import { isDeepStrictEqual } from 'node:util';
import { getOwnedOriginalBoard } from './chat-session-history.js';
import { randomUUID } from 'node:crypto';

import type {
  PaipanCommitRequestDto,
  PaipanCommitResponseDto,
  SavedChartDto,
  PaipanPreviewResponseDto,
  SkillContextEntryDto,
} from '@fateclaw/contracts/chat';

import {
  commitChartPreview,
  hasPreviewClaim,
} from '#infrastructure/repositories/direct-paipan-repository';
import { logger } from '#infrastructure/logger';
import { getRedis } from '#infrastructure/redis';
import {
  toChatSessionDto,
  toMessageDto,
} from '#contracts-adapter/chat-contract';
import { fail, ok, type ServiceResult } from '#shared/service-result';
import { DirectPaipanError, executeDirectPaipan } from './paipan-runtime.js';
const PAIPAN_PREVIEW_TTL_MS = 30 * 60 * 1000;
const PREVIEW_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PREVIEW_EXPIRED_MESSAGE = '预览结果已失效，请重新排盘';

export interface DirectPaipanPreviewRecord {
  previewId: string;
  userId: string | null;
  skill: string;
  requestSummary: string;
  sessionTitle: string;
  skillContextEntry: SkillContextEntryDto;
  createdAt: string;
  expiresAt: string;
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
  const parsed = JSON.parse(raw) as DirectPaipanPreviewRecord;
  if (!parsed || typeof parsed !== 'object')
    throw new Error('排盘预览记录无法解析');
  if (
    parsed.previewId !== previewId ||
    (parsed.userId !== null && typeof parsed.userId !== 'string') ||
    typeof parsed.skill !== 'string' ||
    typeof parsed.requestSummary !== 'string' ||
    typeof parsed.sessionTitle !== 'string' ||
    !parsed.skillContextEntry ||
    typeof parsed.skillContextEntry !== 'object' ||
    typeof parsed.createdAt !== 'string' ||
    typeof parsed.expiresAt !== 'string'
  )
    throw new Error('排盘预览记录缺少必要字段');
  return parsed;
}

export async function previewDirectPaipanForOwnedUser(args: {
  revisionOf?: { versionId: string; sessionId?: string };
  userId?: string;
  skill: string;
  input: Record<string, unknown>;
}): Promise<ServiceResult<PaipanPreviewResponseDto>> {
  const acceptedAt = new Date();
  let parent: SkillContextEntryDto | undefined;
  if (args.revisionOf !== undefined) {
    const ref = args.revisionOf;
    if (
      !args.userId ||
      !ref ||
      typeof ref !== 'object' ||
      Array.isArray(ref) ||
      Object.keys(ref).some(
        (key) => !['sessionId', 'versionId'].includes(key),
      ) ||
      (ref.sessionId !== undefined &&
        (typeof ref.sessionId !== 'string' || !ref.sessionId.trim())) ||
      typeof ref.versionId !== 'string' ||
      !ref.versionId
    )
      return fail(400, '请先选择当前会话的原盘');
    const result = await getOwnedOriginalBoard(
      args.userId,
      ref.versionId,
      ref.sessionId,
    );
    if (!result.ok || result.data.entry.skill !== args.skill)
      return fail(404, '找不到同一术数的原盘');
    parent = result.data.entry;
  }
  try {
    const execution = await executeDirectPaipan({
      acceptedAt,
      skillDir: args.skill,
      input: args.input,
    });
    if (parent && args.revisionOf) {
      const previous = parent.chartInput,
        next = execution.skillContextEntry.chartInput;
      if (!previous || !next) return fail(409, '原盘缺少可复核的排盘参数。');
      const changed = [
        ...new Set([...Object.keys(previous), ...Object.keys(next)]),
      ]
        .filter((k) => !isDeepStrictEqual(previous[k], next[k]))
        .sort();
      if (!changed.length) return fail(400, '参数没有变化，可直接使用原盘。');
      const parentId = args.revisionOf.versionId;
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
      previewId,
      userId: args.userId ?? null,
      skill: execution.skill.dir,
      requestSummary: execution.requestSummary,
      sessionTitle: execution.sessionTitle,
      skillContextEntry: execution.skillContextEntry,
      createdAt,
      expiresAt,
    });

    logger.info(
      {
        userId: args.userId ?? null,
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

export async function commitDirectPaipanForOwnedUser(
  userId: string,
  request: PaipanCommitRequestDto,
): Promise<ServiceResult<PaipanCommitResponseDto | SavedChartDto>> {
  if (
    !request ||
    !['library', 'current_session', 'new_session_from_preview'].includes(
      request.target,
    ) ||
    typeof request.previewId !== 'string' ||
    !PREVIEW_ID_PATTERN.test(request.previewId) ||
    Object.keys(request).some(
      (k) => !['target', 'previewId', 'sessionId'].includes(k),
    ) ||
    (request.target === 'current_session'
      ? typeof request.sessionId !== 'string' || !request.sessionId
      : request.sessionId !== undefined)
  )
    return fail(400, '请选择有效的预览和保存位置。');
  try {
    const record = (await hasPreviewClaim(request.previewId))
      ? null
      : await loadDirectPaipanPreviewRecord(request.previewId);
    const result = await commitChartPreview(userId, request, record);
    if (!result) return fail(410, PREVIEW_EXPIRED_MESSAGE);
    if (record)
      await getRedis()
        .del('direct-paipan:preview:' + request.previewId)
        .catch(() => logger.warn('排盘预览缓存清理失败'));
    if (!result.session) return ok(result.saved);
    return ok({
      ...result.saved,
      session: toChatSessionDto(result.session),
      requestMessage: toMessageDto(result.requestMessage),
      resultMessage: toMessageDto(result.resultMessage),
    });
  } catch (error) {
    return mapDirectPaipanError(error);
  }
}
