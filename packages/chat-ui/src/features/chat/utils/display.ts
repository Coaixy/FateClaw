import {
  legacyBranchAnswer,
  nativeChatQuestions,
  type MessageDto as Message,
} from '@fateclaw/contracts/chat';
import { formatCoins } from '../../../lib/soft-currency';
import type { Locale } from '../../../lib/i18n';

export const AUTO_SCROLL_THRESHOLD = 80;

export const PAIPAN_SKILLS = new Set([
  'bazi-paipan',
  'ziwei-paipan',
  'iching-paipan',
  'jingzhan-paipan',
  'meihua-paipan',
  'liuren-paipan',
  'qimen-paipan',
]);

export type ProgressMessage = Message & {
  metadata: {
    kind: 'progress' | 'tool_trace';
    stage?: string;
    workflow?: string;
    query_text?: string;
    tool_call_id?: string;
    tool_name?: string;
    tool_label?: string;
    tool_status?: 'running' | 'completed' | 'failed';
    tool_path?: string;
  };
};

export function formatChatDuration(
  value: unknown,
  t?: (key: string, params?: Record<string, string | number>) => string,
): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }

  const prefix = t?.('format.chatDurationPrefix') ?? '耗时';
  if (value < 10_000) {
    return `${prefix} ${(value / 1000).toFixed(1)}s`;
  }

  const seconds = Math.round(value / 1000);
  if (seconds < 60) {
    return `${prefix} ${seconds}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) {
    return remainingSeconds > 0
      ? `${prefix} ${minutes}m ${remainingSeconds}s`
      : `${prefix} ${minutes}m`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0
    ? `${prefix} ${hours}h ${remainingMinutes}m`
    : `${prefix} ${hours}h`;
}

export function formatChatCostLabels(
  metadata: unknown,
  locale?: Locale,
  t?: (key: string, params?: Record<string, string | number>) => string,
): string[] {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return [];
  }

  const data = metadata as {
    actual_charge_coins?: unknown;
    usage?: { promptTokens?: number; completionTokens?: number };
    billing_status?: string;
  };
  const labels: string[] = [];
  const input = data.usage?.promptTokens,
    output = data.usage?.completionTokens;
  if (data.billing_status === 'pending' || data.billing_status === 'review')
    return [t?.('format.feePending') ?? '费用核对中'];
  if (data.billing_status === 'waived')
    return [t?.('format.feeWaived') ?? '本次未扣费'];

  if (
    typeof data.actual_charge_coins === 'number' &&
    Number.isFinite(data.actual_charge_coins) &&
    data.actual_charge_coins >= 0
  ) {
    const coins = formatCoins(data.actual_charge_coins, locale);
    labels.push(t?.('format.walletCharged', { coins }) ?? `积分实扣 ${coins}`);
    if (
      typeof input === 'number' &&
      Number.isSafeInteger(input) &&
      input >= 0 &&
      typeof output === 'number' &&
      Number.isSafeInteger(output) &&
      output >= 0
    ) {
      labels.push(
        t?.('format.meteredTokens', { input, output }) ??
          `输入 ${input} · 输出 ${output} Token`,
      );
    }
  }

  return labels;
}

function getMessageKind(message: Message) {
  const metadata = message.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }

  const kind = (metadata as Record<string, unknown>).kind;
  return typeof kind === 'string' ? kind : null;
}

export function isStreamingAssistantMessage(message: Message) {
  return (
    Boolean(message.is_bot_message) && getMessageKind(message) === 'streaming'
  );
}

export function isThinkingMessage(message: Message) {
  return (
    Boolean(message.is_bot_message) && getMessageKind(message) === 'thinking'
  );
}

export function isFinalAssistantMessage(message: Message) {
  const kind = getMessageKind(message);
  return (
    Boolean(message.is_bot_message) && (kind === 'final' || kind === 'error')
  );
}

export function hasFinalAssistantAfterLatestUser(messages: Message[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (!messages[index].is_bot_message) {
      return messages.slice(index + 1).some(isFinalAssistantMessage);
    }
  }

  return messages.some(isFinalAssistantMessage);
}

export function isProgressMessage(
  message: Message,
): message is ProgressMessage {
  return (
    message.metadata?.kind === 'progress' ||
    message.metadata?.kind === 'tool_trace'
  );
}

export function getProgressStageLabel(
  stage?: string,
  t?: (key: string, params?: Record<string, string | number>) => string,
) {
  if (!stage) return t?.('format.progressProcessing') ?? '处理中';
  if (stage.startsWith('tool_')) return t?.('format.progressReading') ?? '查阅';
  if (stage === 'knowledge_hit') {
    return t?.('format.progressKnowledgeHit') ?? '命中知识库';
  }
  if (stage === 'knowledge_retrieving') {
    return t?.('format.progressStartInterpret') ?? '开始解读';
  }
  if (stage === 'knowledge_section') {
    return t?.('format.progressKnowledgeSection') ?? '检索章节';
  }
  if (stage.startsWith('board_')) return t?.('format.progressPaipan') ?? '排盘';
  if (stage.startsWith('interpret_')) {
    return t?.('format.progressInterpret') ?? '解读';
  }
  if (stage.startsWith('general_'))
    return t?.('format.progressHandle') ?? '处理';
  return t?.('format.progressProcessing') ?? '处理中';
}

const KNOWLEDGE_TRAJECTORY_STAGES = new Set([
  'knowledge_hit',
  'knowledge_retrieving',
  'knowledge_section',
]);

export function isKnowledgeTrajectoryMessage(message: Message): boolean {
  const stage = message.metadata?.stage;
  return (
    message.metadata?.kind === 'progress' &&
    typeof stage === 'string' &&
    KNOWLEDGE_TRAJECTORY_STAGES.has(stage)
  );
}

export function isToolTraceMessage(message: Message): boolean {
  return message.metadata?.kind === 'tool_trace';
}

export function isTrajectoryBlockMessage(message: Message): boolean {
  return (
    Boolean(message.is_bot_message) &&
    (isThinkingMessage(message) ||
      isToolTraceMessage(message) ||
      isKnowledgeTrajectoryMessage(message))
  );
}

function isHiddenDisplayMessage(message: Message): boolean {
  const metadata = message.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return false;
  }

  return (
    !message.is_bot_message &&
    metadata.kind === 'board_request' &&
    metadata.workflow === 'direct_paipan'
  );
}

export function canHostToolTraceFooter(message: Message): boolean {
  return (
    Boolean(message.is_bot_message) &&
    !isProgressMessage(message) &&
    !isThinkingMessage(message) &&
    message.metadata?.kind !== 'visualization_result' &&
    message.metadata?.kind !== 'reconnecting'
  );
}

export function filterProgressMessages<T extends Message>(messages: T[]): T[] {
  return messages.filter(
    (message) =>
      !isHiddenDisplayMessage(message) &&
      (!isProgressMessage(message) ||
        isKnowledgeTrajectoryMessage(message) ||
        isToolTraceMessage(message)),
  );
}

export function getLatestProgressLabel(
  messages: Message[],
  t?: (key: string, params?: Record<string, string | number>) => string,
) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message.is_bot_message || isFinalAssistantMessage(message)) break;
    if (isProgressMessage(message)) {
      return getProgressStageLabel(message.metadata.stage, t);
    }
  }
  return null;
}

export function isNearBottom(element: HTMLDivElement) {
  return (
    element.scrollHeight - element.scrollTop - element.clientHeight <=
    AUTO_SCROLL_THRESHOLD
  );
}

export function areMessagesEqual(previous: Message[], next: Message[]) {
  if (previous.length !== next.length) return false;

  for (let index = 0; index < previous.length; index += 1) {
    if (!areMessageValuesEqual(previous[index], next[index])) {
      return false;
    }
  }

  return true;
}

export function areMessageValuesEqual(previous: Message, next: Message) {
  return (
    previous === next ||
    (previous.id === next.id &&
      previous.content === next.content &&
      previous.timestamp === next.timestamp &&
      previous.tool_context === next.tool_context &&
      previous.account_id === next.account_id &&
      previous.sender === next.sender &&
      previous.sender_name === next.sender_name &&
      previous.is_from_me === next.is_from_me &&
      previous.is_bot_message === next.is_bot_message &&
      JSON.stringify(previous.metadata) === JSON.stringify(next.metadata))
  );
}

export type QuestionDisplayMessage = Message & { answerSummary?: string };
export function visibleQuestionHistory(
  messages: Message[],
): QuestionDisplayMessage[] {
  const answered = new Map<string, Message>();
  for (const m of messages)
    if (!m.is_bot_message && m.metadata?.answer_to)
      answered.set(m.metadata.answer_to, m);
  if (!answered.size) return messages;
  const changes = new Map<Message, QuestionDisplayMessage>();
  for (const m of messages) {
    const meta = m.metadata;
    const user = meta?.question_id && answered.get(meta.question_id);
    if (!m.is_bot_message || !user || !meta?.questions) continue;
    const legacy =
      user.metadata?.question_path === undefined
        ? legacyBranchAnswer(
            nativeChatQuestions(meta.questions) ?? [],
            user.content,
          )
        : undefined;
    const path = user.metadata?.question_path ?? legacy?.path;
    if (
      !Array.isArray(path) ||
      !path.length ||
      path.length >= meta.questions.length
    )
      continue;
    const visible = path.map((i) => meta.questions![i]).filter(Boolean);
    if (visible.length !== path.length) continue;
    changes.set(m, { ...m, content: visible.map((q) => q.title).join('\n') });
    if (legacy && user.content.includes('\n'))
      changes.set(user, { ...user, answerSummary: legacy.content });
  }
  if (!changes.size) return messages;
  return messages.map((m) => changes.get(m) ?? m);
}
