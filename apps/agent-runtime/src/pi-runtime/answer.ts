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
  // 底层 provider 会把 prompt cache 单独拆成 cacheRead/cacheWrite。
  // FateClaw 当前只有输入/输出两档价格，缓存 token 按输入 token 口径计入，避免低估实际消耗。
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

/**
 * 读取 Pi 会话最后一条 assistant 消息的正文与失败信息。
 *
 * Pi SDK 的 Provider 请求失败不会保证 `session.prompt()` 抛异常，而是可能返回一条
 * `stopReason: "error"`、正文为空、错误写在 `errorMessage` 的 assistant 消息。
 * 这里只读取最后一条 assistant，避免当前轮失败时误拿历史回复当成本轮结果。
 *
 * @param messages Pi session 当前保存的完整消息列表。
 * @returns 最后一条 assistant 的正文和错误；没有 assistant 时返回 null。
 */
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

/** A provider can start the public answer, render its figure, and then
 * resume at the figure reference. Preserve only the text introducing that
 * successful figure. Ordinary tool chatter and non-text blocks stay private. */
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
