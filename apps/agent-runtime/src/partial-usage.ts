import type { TokenUsage } from './types.js';

/**
 * 请求中途报错时"截至出错已真实消耗的 Token 用量"载体。
 *
 * 事件采集器按回合累计用量。将快照挂到异常上，让请求边界在失败时也能上报。
 */
const PARTIAL_USAGE = Symbol('fateclaw.partialUsage');

/**
 * 把请求中途已累计的真实 Token 用量挂到 error 上,供边界层上报。
 *
 * @param error 即将上抛的异常(非对象时静默忽略)。
 * @param usage 截至出错时的累计用量;内部做浅拷贝快照,避免后续被继续改动。
 */
export function attachPartialUsage(error: unknown, usage: TokenUsage): void {
  if (error && typeof error === 'object') {
    (error as Record<symbol, unknown>)[PARTIAL_USAGE] = { ...usage };
  }
}

/**
 * 从 error 上读回中途累计的真实 Token 用量。
 *
 * @param error 捕获到的异常。
 * @returns 挂载的 partial usage;未挂载或类型不符时返回 undefined。
 */
export function readPartialUsage(error: unknown): TokenUsage | undefined {
  if (error && typeof error === 'object') {
    const usage = (error as Record<symbol, unknown>)[PARTIAL_USAGE];
    if (usage && typeof usage === 'object') {
      return usage as TokenUsage;
    }
  }
  return undefined;
}
