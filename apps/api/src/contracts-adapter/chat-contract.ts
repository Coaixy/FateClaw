import {
  hasToolMarkup,
  INVALID_OUTPUT_MESSAGE,
} from '@fateclaw/contracts/chat';
import { CHART_TITLES } from '@fateclaw/contracts/agent';
import type {
  ChatSessionDto,
  SharedChatSessionDto,
  MessageDto,
  QueryProcessResponseDto,
  QueryProcessStepDto,
  SessionMessageListResponseDto,
} from '@fateclaw/contracts/chat';

import type { ChatSession, NewMessage } from '#shared/types';
import { normalizeOwnedChatSessionTitle } from '#shared/chat-session-title-policy';
import { formatOfficialPaipan } from '#modules/chat/paipan-formatters';

function refreshChartText(context: string | null | undefined): string | null {
  if (!context) return context ?? null;
  let entries: unknown;
  try {
    entries = JSON.parse(context);
  } catch (error) {
    if (error instanceof SyntaxError) return context;
    throw error;
  }
  if (!Array.isArray(entries)) return context;
  let changed = false;
  const refreshed = entries.map((entry) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !Object.hasOwn(CHART_TITLES, entry.skill) ||
      entry.artifactData == null
    ) {
      return entry;
    }
    // AI board reads rebuild text from stored facts; clipboard exports must use the same formatter.
    const output = formatOfficialPaipan(entry.skill, entry.artifactData);
    if (!output || output === entry.output) return entry;
    changed = true;
    return { ...entry, output };
  });
  return changed ? JSON.stringify(refreshed) : context;
}

// Use the same user-visible names in old records and process receipts.
const publicActions: Record<string, string> = {
  consider_answer: '整理答复',
  read: '查阅解读资料',
  grep: '检索解读资料',
  paipan_catalog: '查看排盘方法',
  create_paipan: '排盘',
  get_session_board: '核对原盘',
  get_current_time: '核对时间',
  get_ganzhi_by_datetime: '核对干支',
  reverse_ganzhi: '反查干支',
  render_visualization: '制作图表',
  ask_user: '确认信息',
  read_soul: '查看偏好',
  edit_soul: '更新偏好',
  search_memory: '回顾相关记忆',
  get_memory_source: '核对记忆来源',
  remember_memory: '记录记忆',
  forget_memory: '遗忘记忆',
  update_memory: '更新记忆',
};

export function actionTitle(name: string) {
  return Object.hasOwn(publicActions, name) ? publicActions[name] : '处理问题';
}

// Archive compatibility. Preserve the original row and any actual charge.
function publishedMessage(message: NewMessage): NewMessage {
  if (!message.is_bot_message || !hasToolMarkup(message.content))
    return message;
  const metadata = message.metadata as MessageDto['metadata'];
  const actions = Array.isArray(metadata?.steps) ? metadata.steps : [];
  const charts = actions.filter((step) => step?.tool_name === 'create_paipan');
  const content = charts.some((step) => step.tool_status === 'completed')
    ? '这次未能完成解读，请先查看对话中已保存的盘面。'
    : charts.some((step) => step.tool_status === 'failed')
      ? '这次没有生成盘面，可以重新发送原问题。'
      : INVALID_OUTPUT_MESSAGE;
  return {
    ...message,
    content,
    metadata: {
      ...metadata,
      kind: 'error',
      outcome: 'invalid_output',
      turn_complete: true,
      question_format: undefined,
      questions: undefined,
      question_id: undefined,
    },
    tool_context: null,
  };
}

export function toMessageDto(raw: NewMessage): MessageDto {
  const message = publishedMessage(raw);
  const metadata =
    message.metadata &&
    typeof message.metadata === 'object' &&
    !Array.isArray(message.metadata)
      ? (message.metadata as MessageDto['metadata'])
      : null;

  // Project historical diagnostics into the same public progress vocabulary
  // as new turns. Keep the original rows in the offline source for migration.
  const legacy =
    message.is_bot_message &&
    (metadata?.kind === 'thinking' || metadata?.kind === 'tool_trace');
  const name =
    metadata?.kind === 'thinking'
      ? 'consider_answer'
      : (metadata?.tool_name ?? '');
  const action = Object.hasOwn(publicActions, name) ? name : 'other';
  return {
    id: message.id,
    ...((message as { session_sequence?: string }).session_sequence
      ? {
          sequence: Number(
            (message as { session_sequence?: string }).session_sequence,
          ),
        }
      : {}),
    account_id: message.account_id,
    sender: message.sender,
    sender_name: message.sender_name,
    content: legacy ? actionTitle(action) : message.content,
    timestamp: message.timestamp,
    is_from_me: Boolean(message.is_from_me),
    is_bot_message: Boolean(message.is_bot_message),
    metadata: legacy
      ? {
          kind: 'tool_trace',
          tool_name: action,
          tool_call_id: 'history-' + message.id,
          tool_status:
            metadata?.tool_status === 'failed' ? 'failed' : 'completed',
        }
      : metadata,
    tool_context: legacy ? null : refreshChartText(message.tool_context),
  };
}

export function toChatSessionDto(session: ChatSession): ChatSessionDto {
  return {
    ...(session.id.startsWith('session-temp-') ? { temporary: true } : {}),
    ...(session.model_pool_key
      ? { model_pool_key: session.model_pool_key }
      : {}),
    id: session.id,
    account_id: session.account_id,
    title: normalizeOwnedChatSessionTitle(session.title),
    created_at: session.created_at,
    updated_at: session.updated_at,
    ...(session.share_active ? { share_active: true } : {}),
    share_token: session.share_token ?? null,
    deleted_at: session.deleted_at ?? null,
    client_id: session.client_id ?? null,
  };
}

function shareableArtifacts(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    const entries: unknown = JSON.parse(raw);
    if (!Array.isArray(entries)) return null;
    const visible = entries.filter(
      (item) =>
        item &&
        typeof item.skill === 'string' &&
        (Object.hasOwn(CHART_TITLES, item.skill) ||
          item.skill === 'visualization' ||
          item.skill.startsWith('user-pasted-board::')),
    );
    return visible.length
      ? refreshChartText(
          JSON.stringify(
            visible.map(
              ({
                chartInput: _input,
                revision: _revision,
                receipt: _receipt,
                ...rest
              }) => rest,
            ),
          ),
        )
      : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function toSharedMessageDto(raw: NewMessage): MessageDto {
  const message = publishedMessage(raw);
  const sourceMetadata =
    message.metadata &&
    typeof message.metadata === 'object' &&
    !Array.isArray(message.metadata)
      ? (message.metadata as Record<string, unknown>)
      : null;
  const metadata =
    typeof sourceMetadata?.kind === 'string'
      ? ({
          kind: sourceMetadata.kind,
          turn_complete:
            typeof sourceMetadata.turn_complete === 'boolean'
              ? sourceMetadata.turn_complete
              : undefined,
        } satisfies MessageDto['metadata'])
      : null;

  return {
    id: message.id,
    account_id: 'shared',
    sender: message.is_bot_message ? 'assistant' : 'user',
    sender_name: message.sender_name,
    content: message.content,
    timestamp: message.timestamp,
    is_from_me: Boolean(message.is_from_me),
    is_bot_message: Boolean(message.is_bot_message),
    metadata,
    tool_context: shareableArtifacts(message.tool_context),
  };
}

export function toSharedChatSessionDto(args: {
  session: ChatSession;
  messages: NewMessage[];
}): SharedChatSessionDto {
  return {
    id: args.session.id,
    title: normalizeOwnedChatSessionTitle(args.session.title),
    created_at: args.session.created_at,
    updated_at: args.session.updated_at,
    messages: args.messages
      .filter((message) => {
        const kind = (message.metadata as { kind?: string } | null)?.kind;
        return (
          !kind ||
          [
            'user_pasted_board',
            'final',
            'assistant',
            'error',
            'board_request',
            'board_result',
            'visualization_result',
          ].includes(kind)
        );
      })
      .map(toSharedMessageDto),
  };
}

export function toSessionMessageListResponseDto(
  messages: NewMessage[],
  processing: boolean,
  options?: {
    processingRequestId?: string | null;
    continuationBlocked?: boolean;
    continuationBlockReason?: 'pi_session_missing';
    continuationBlockMessage?: string;
  },
): SessionMessageListResponseDto {
  return {
    messages: messages.map(toMessageDto),
    processing,
    processing_request_id: options?.processingRequestId ?? null,
    continuation_blocked: options?.continuationBlocked,
    continuation_block_reason: options?.continuationBlockReason,
    continuation_block_message: options?.continuationBlockMessage,
  };
}

export function toQueryProcessStepDtos(
  steps: QueryProcessStepDto[],
): QueryProcessStepDto[] {
  return steps;
}

export function toQueryProcessResponseDto(
  data: QueryProcessResponseDto,
): QueryProcessResponseDto {
  return {
    available: data.available,
    request_id: data.request_id,
    timeline: toQueryProcessStepDtos(data.timeline),
  };
}
