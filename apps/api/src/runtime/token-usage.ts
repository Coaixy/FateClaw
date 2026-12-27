import type { ResponseIpcPayload } from '@fateclaw/contracts/agent';

export function waiveFailedModelCharge(
  result: Pick<ResponseIpcPayload, 'status' | 'publicReasonCode'>,
): boolean {
  return result.status === 'error' && result.publicReasonCode !== 'user_stop';
}

export interface RuntimeTokenUsageInput {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  cacheRead?: number;
  cacheWrite?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

export interface NormalizedRuntimeTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

function tokenNumber(value: number | undefined): number {
  if (!Number.isFinite(value) || !value || value < 0) return 0;
  return Math.trunc(value);
}

export function normalizeRuntimeTokenUsage(
  usage: RuntimeTokenUsageInput | null | undefined,
): NormalizedRuntimeTokenUsage {
  const promptTokens = tokenNumber(usage?.promptTokens);
  const completionTokens = tokenNumber(usage?.completionTokens);
  const declaredTotalTokens = tokenNumber(usage?.totalTokens);
  const splitTotalTokens = promptTokens + completionTokens;
  const explicitCacheTokens =
    tokenNumber(usage?.cacheRead) +
    tokenNumber(usage?.cacheWrite) +
    tokenNumber(usage?.cacheReadTokens) +
    tokenNumber(usage?.cacheWriteTokens);
  const extraInputTokens =
    declaredTotalTokens > 0
      ? Math.max(0, declaredTotalTokens - splitTotalTokens)
      : explicitCacheTokens;

  const normalizedPromptTokens = promptTokens + extraInputTokens;
  const normalizedSplitTotalTokens = normalizedPromptTokens + completionTokens;

  return {
    promptTokens: normalizedPromptTokens,
    completionTokens,
    totalTokens: Math.max(declaredTotalTokens, normalizedSplitTotalTokens),
  };
}
