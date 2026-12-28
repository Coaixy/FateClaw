import {
  hasToolMarkup,
  INVALID_OUTPUT_MESSAGE,
} from '@fateclaw/contracts/chat';
import type {
  ChatSessionDto,
  MessageDto,
  QueryProcessResponseDto,
  QueryProcessStepDto,
  SessionMessageListResponseDto,
} from '@fateclaw/contracts/chat';

import type { ChatSession, NewMessage } from '#shared/types';
import { normalizeOwnedChatSessionTitle } from '#shared/chat-session-title-policy';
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

function publishedMessage(message: NewMessage): NewMessage {
  if (message.role !== 'assistant' || !hasToolMarkup(message.content))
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
    artifacts: [],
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

  return {
    id: message.id,
    ...(message.session_sequence
      ? { sequence: Number(message.session_sequence) }
      : {}),
    role: message.role,
    content: message.content,
    timestamp: new Date(message.timestamp).toISOString(),
    metadata,
    ...(message.chart_version_id
      ? { chart_version_id: message.chart_version_id }
      : {}),
    ...(message.artifacts?.length ? { artifacts: message.artifacts } : {}),
  };
}

export function toChatSessionDto(session: ChatSession): ChatSessionDto {
  return {
    id: session.id,
    temporary: session.temporary,
    title: normalizeOwnedChatSessionTitle(session.title),
    created_at: new Date(session.created_at).toISOString(),
    updated_at: new Date(session.updated_at).toISOString(),
    ...(session.share_active ? { share_active: true } : {}),
    deleted_at: session.deleted_at
      ? new Date(session.deleted_at).toISOString()
      : null,
  };
}

export function toSessionMessageListResponseDto(
  messages: NewMessage[],
  processing: boolean,
  options?: {
    processingRequestId?: string | null;
  },
): SessionMessageListResponseDto {
  return {
    messages: messages.map(toMessageDto),
    processing,
    processing_request_id: options?.processingRequestId ?? null,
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
