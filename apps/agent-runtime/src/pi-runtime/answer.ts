import type { Message } from '@earendil-works/pi-ai';
import { toolOutcome } from './turn-reads.js';
import type { TokenUsage } from '#agent/types';
import {
  readModelFailure,
  type ModelFailure,
} from '@fateclaw/contracts/model-settings';
export function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (
        item &&
        typeof item === 'object' &&
        (item as { type?: unknown }).type === 'text' &&
        typeof (item as { text?: unknown }).text === 'string'
      ) {
        return (item as { text: string }).text;
      }
      return '';
    })
    .join('');
}

export function answerMessages(messages: Message[], system: string): Message[] {
  let index = messages.length - 1;
  while (index >= 0 && messages[index].role !== 'user') index--;
  const user = messages[index];
  if (user?.role !== 'user') throw new Error('找不到本轮提问');
  const evidence: string[] = [];
  for (const message of messages.slice(index + 1)) {
    if (message.role !== 'toolResult' || toolOutcome(message) !== 'new')
      continue;
    const text = textFromContent(message.content);
    if (text) evidence.push(text);
  }
  return [
    { role: 'system', content: system, timestamp: user.timestamp },
    ...messages
      .slice(0, index)
      .filter((m) => m.role === 'user' || m.role === 'assistant'),
    {
      ...user,
      content: evidence.length
        ? '## 本次取得的参考材料\n' +
          evidence.join('\n\n') +
          '\n\n## 用户本次输入\n' +
          textFromContent(user.content)
        : user.content,
    },
  ];
}

export function isAssistantMessage(value: unknown): value is {
  role: 'assistant';
  content: unknown;
  usage?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    totalTokens?: number;
  };
  stopReason?: string;
  errorMessage?: string;
  modelFailure?: unknown;
} {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    (value as { role?: unknown }).role === 'assistant'
  );
}

export function mergeAssistantUsage(
  usage: TokenUsage,
  message: {
    usage?: {
      input?: number;
      output?: number;
      cacheRead?: number;
      cacheWrite?: number;
      totalTokens?: number;
    };
  },
): void {
  if (!message.usage) return;
  const cacheReadTokens = message.usage.cacheRead ?? 0;
  const cacheWriteTokens = message.usage.cacheWrite ?? 0;
  const promptTokens =
    (message.usage.input ?? 0) + cacheReadTokens + cacheWriteTokens;
  const completionTokens = message.usage.output ?? 0;
  if (cacheReadTokens)
    usage.cacheReadTokens = (usage.cacheReadTokens ?? 0) + cacheReadTokens;
  if (cacheWriteTokens)
    usage.cacheWriteTokens = (usage.cacheWriteTokens ?? 0) + cacheWriteTokens;
  usage.promptTokens += promptTokens;
  usage.completionTokens += completionTokens;
  usage.totalTokens +=
    message.usage.totalTokens ?? promptTokens + completionTokens;
}

export function extractLatestAssistantResult(messages: unknown[]): {
  text: string | null;
  error: string | null;
  modelFailure?: ModelFailure;
} | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!isAssistantMessage(message)) continue;
    const text = textFromContent(message.content).trim();
    const errorMessage = message.errorMessage?.trim();
    const error =
      message.stopReason === 'error' ||
      (message.stopReason !== 'aborted' && Boolean(errorMessage))
        ? errorMessage || '模型服务返回错误，但没有提供错误详情'
        : null;
    const modelFailure = error
      ? readModelFailure(message.modelFailure)
      : undefined;
    return {
      text: text || null,
      error,
      ...(modelFailure ? { modelFailure } : {}),
    };
  }
  return null;
}

export function withFigureIntroduction(
  messages: unknown[],
  text: string,
): string {
  if (!text.startsWith('```visualization\n')) return text;
  for (let i = messages.length - 2; i > 0; i--) {
    const result = messages[i] as {
      role?: string;
      toolName?: string;
      toolCallId?: string;
      isError?: boolean;
      details?: { saved?: boolean; reference?: string };
    };
    if (
      result?.role !== 'toolResult' ||
      result.toolName !== 'render_visualization' ||
      result.isError ||
      !result.details?.saved ||
      !result.details.reference ||
      !text.startsWith(result.details.reference)
    )
      continue;
    const intro = messages[i - 1];
    if (!isAssistantMessage(intro) || !Array.isArray(intro.content))
      return text;
    const calls = intro.content.filter((c) => c.type === 'toolCall');
    if (
      calls.length !== 1 ||
      calls[0].name !== result.toolName ||
      calls[0].id !== result.toolCallId
    )
      return text;
    const lead = textFromContent(intro.content).trim();
    if (!lead || text.includes(lead)) return text;
    return lead + '\n\n' + text;
  }
  return text;
}
