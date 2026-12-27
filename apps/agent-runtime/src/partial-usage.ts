import type { TokenUsage } from './types.js';

const PARTIAL_USAGE = Symbol('fateclaw.partialUsage');

export function attachPartialUsage(error: unknown, usage: TokenUsage): void {
  if (error && typeof error === 'object') {
    (error as Record<symbol, unknown>)[PARTIAL_USAGE] = { ...usage };
  }
}

export function readPartialUsage(error: unknown): TokenUsage | undefined {
  if (error && typeof error === 'object') {
    const usage = (error as Record<symbol, unknown>)[PARTIAL_USAGE];
    if (usage && typeof usage === 'object') {
      return usage as TokenUsage;
    }
  }
  return undefined;
}
