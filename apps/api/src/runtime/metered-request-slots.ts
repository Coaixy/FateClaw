import { getRedis } from '#infrastructure/redis';
import { AI_CHAT_REQUEST_TIMEOUT_MS } from '#shared/timeout-chain';

// Low-balance accounts may have one unsettled request, even across sessions.
// The request-to-user key permits cleanup by request ID on any API instance.
const PER_USER_METERED_ZKEY_PREFIX = 'agent:user-metered:z:';
const PER_USER_METERED_OWNER_PREFIX = 'agent:user-metered:o:';
// 含「积分不足」关键词，chat-session-service 据此映射为 402（见 isPaymentRequiredError）。
export const LOW_BALANCE_CONCURRENCY_MESSAGE =
  '积分不足以同时进行多个解读，请等当前解读完成或充值后再试';

function perUserMeteredZKey(userId: string): string {
  return `${PER_USER_METERED_ZKEY_PREFIX}${userId}`;
}
function perUserMeteredOwnerKey(requestId: string): string {
  return `${PER_USER_METERED_OWNER_PREFIX}${requestId}`;
}

/**
 * 尝试为低余额用户领取一个 per-user metered 在途名额。
 *
 * @returns 名额未满则占用并返回 true；已达上限返回 false（调用方应拒绝该请求）。
 * @remarks 仅对低余额 metered 请求调用；陈旧项按超时窗口自动剪除，避免漏释放永久锁死。
 */
export async function tryAcquirePerUserMeteredSlot(input: {
  userId: string;
  requestId: string;
  limit: number;
}): Promise<boolean> {
  const now = Date.now();
  const staleMs = AI_CHAT_REQUEST_TIMEOUT_MS;
  const acquired = await getRedis().eval(
    `
    redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[3])
    if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
      return 0
    end
    redis.call('ZADD', KEYS[1], ARGV[2], ARGV[4])
    redis.call('PEXPIRE', KEYS[1], ARGV[5])
    return 1
    `,
    1,
    perUserMeteredZKey(input.userId),
    input.limit,
    now,
    now - staleMs,
    input.requestId,
    staleMs,
  );
  if (acquired === 1) {
    // 反查键：释放点只有 requestId，借此定位 userId。带 TTL 兜底漏释放。
    await getRedis().set(
      perUserMeteredOwnerKey(input.requestId),
      input.userId,
      'PX',
      staleMs,
    );
    return true;
  }
  return false;
}

/**
 * 释放某请求占用的 per-user metered 名额（只凭 requestId）。
 *
 * @remarks 幂等：未 gate 或已释放的请求查不到反查键 → 直接返回，无副作用；
 *          可在所有全局槽释放点无条件调用，对非 gated（含微信）请求是空操作。
 *          导出供 inbox-stall-sweeper 在代消费无主 outbox 响应时释放对应名额。
 */
export async function releasePerUserMeteredSlotByRequestId(
  requestId?: string,
): Promise<void> {
  if (!requestId) return;
  const ownerKey = perUserMeteredOwnerKey(requestId);
  const userId = await getRedis().get(ownerKey);
  if (!userId) return;
  await getRedis().zrem(perUserMeteredZKey(userId), requestId);
  await getRedis().del(ownerKey);
}
