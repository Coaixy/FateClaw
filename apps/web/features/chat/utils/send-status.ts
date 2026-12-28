import type {
  chatSessionsApi,
  ChatSessionStreamEvent,
  ChatSessionRequestOptions,
  ChatSessionSendOptions,
  Message,
} from '../api';
export const DEFAULT_AI_CHAT_ERROR_MESSAGE =
  '抱歉，AI 服务暂时不可用，请稍后重试';
const GENERIC_REQUEST_FAILED_MESSAGE = '请求失败，请检查后重试';
export const AI_CHAT_RECONNECTING_MESSAGE = '请求断开，正在重连';
type ChatSessionSender = typeof chatSessionsApi.send;
type ChatSessionSendRequestOptions = ChatSessionRequestOptions;
export function isRecoverableChatSendInterruption(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const status = (error as { status?: unknown }).status;
  return status === 0;
}

export function getAiChatStreamErrorMessage(
  event: Pick<
    Extract<ChatSessionStreamEvent, { type: 'error' }>,
    'publicErrorText' | 'error'
  >,
): string {
  const publicErrorText = event.publicErrorText?.trim();
  if (publicErrorText) return publicErrorText;

  const rawError = event.error?.trim();
  return rawError || DEFAULT_AI_CHAT_ERROR_MESSAGE;
}

export function getAiChatSendErrorMessage(error: unknown): string {
  const status =
    error instanceof Error ? (error as { status?: unknown }).status : null;
  if (status === 429) return '请求较多，请稍后从草稿重试。';
  if (status === 413) return '消息太长，请精简内容后重试。';
  if (status === 401) return '登录已过期，请重新登录后再发送。';
  if (status === 410) {
    return DEFAULT_AI_CHAT_ERROR_MESSAGE;
  }

  const message =
    error instanceof Error
      ? error.message.trim()
      : DEFAULT_AI_CHAT_ERROR_MESSAGE;
  if (
    typeof status === 'number' &&
    status >= 400 &&
    (!message || message === GENERIC_REQUEST_FAILED_MESSAGE)
  ) {
    return status < 500
      ? '请核对输入参数后再试。'
      : '服务暂时不可用，请稍后核对发送状态。';
  }
  if (
    !message ||
    message === GENERIC_REQUEST_FAILED_MESSAGE ||
    message.startsWith('网络连接失败')
  ) {
    return AI_CHAT_RECONNECTING_MESSAGE;
  }
  return message;
}

function isReconnectNoticeMessage(message: Message) {
  return (
    Boolean(message.role === 'assistant') &&
    message.metadata?.kind === 'reconnecting'
  );
}

export function withoutReconnectNoticeMessages(messages: Message[]) {
  return messages.filter((message) => !isReconnectNoticeMessage(message));
}

export function normalizeMessageMetadata(value: unknown): Message['metadata'] {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Message['metadata'])
    : null;
}

export async function sendChatSessionMessageWithOptions(
  sender: ChatSessionSender,
  sessionId: string,
  content: string,
  sendOptions?: ChatSessionSendOptions,
  requestOptions?: ChatSessionSendRequestOptions,
) {
  if (requestOptions) {
    return sender(sessionId, content, sendOptions, requestOptions);
  }
  return sender(sessionId, content, sendOptions);
}
