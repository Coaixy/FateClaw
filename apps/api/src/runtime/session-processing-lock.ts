import { getRedis } from '#infrastructure/redis';

export function sessionProcessingLockKey(sessionId: string): string {
  return `session:processing:${sessionId}`;
}

export async function claimOrRefreshSessionProcessingLock(
  sessionId: string | undefined,
  requestId: string | undefined,
  ttlSeconds: number,
): Promise<boolean> {
  if (!sessionId || !requestId) return false;
  const claimed = await getRedis().eval(
    `
    local current = redis.call('GET', KEYS[1])
    if current == ARGV[1] then
      return redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
    end
    if not current then
      redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[2]))
      return 1
    end
    return 0
    `,
    1,
    sessionProcessingLockKey(sessionId),
    requestId,
    ttlSeconds,
  );
  return claimed === 1;
}

export async function releaseSessionProcessingLock(
  sessionId: string | undefined,
  requestId: string | undefined,
): Promise<boolean> {
  if (!sessionId || !requestId) return false;
  const released = await getRedis().eval(
    `
    if redis.call('GET', KEYS[1]) == ARGV[1] then
      return redis.call('DEL', KEYS[1])
    end
    return 0
    `,
    1,
    sessionProcessingLockKey(sessionId),
    requestId,
  );
  return released === 1;
}
