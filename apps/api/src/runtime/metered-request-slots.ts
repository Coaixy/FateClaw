import { getRedis } from '#infrastructure/redis';
import { AI_CHAT_REQUEST_TIMEOUT_MS } from '#shared/timeout-chain';

const PER_USER_METERED_ZKEY_PREFIX = 'agent:user-metered:z:';
const PER_USER_METERED_OWNER_PREFIX = 'agent:user-metered:o:';
export const LOW_BALANCE_CONCURRENCY_MESSAGE =
  '积分不足以同时进行多个解读，请等当前解读完成或充值后再试';

function perUserMeteredZKey(userId: string): string {
  return `${PER_USER_METERED_ZKEY_PREFIX}${userId}`;
}
function perUserMeteredOwnerKey(requestId: string): string {
  return `${PER_USER_METERED_OWNER_PREFIX}${requestId}`;
}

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
