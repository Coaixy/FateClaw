import { getRedis } from '#infrastructure/redis';

const MAX_BACKOFF_MS = 10 * 60 * 1000;
const BASE_BACKOFF_MS = 1000;
const ENTRY_TTL_SEC = 24 * 60 * 60;

function buildKey(key: string): { failsKey: string; nextKey: string } {
  return {
    failsKey: `ratelimit:${key}:fails`,
    nextKey: `ratelimit:${key}:next`,
  };
}

export async function rateLimitCheck(key: string): Promise<{
  allowed: boolean;
  retryAfterMs?: number;
}> {
  const { nextKey } = buildKey(key);
  const raw = await getRedis().get(nextKey);
  if (!raw) return { allowed: true };
  const nextAllowedAt = parseInt(raw, 10);
  if (!Number.isFinite(nextAllowedAt)) return { allowed: true };
  const now = Date.now();
  if (now >= nextAllowedAt) return { allowed: true };
  return { allowed: false, retryAfterMs: nextAllowedAt - now };
}

export async function rateLimitRecordFail(key: string): Promise<void> {
  const { failsKey, nextKey } = buildKey(key);
  const fails = await getRedis().incr(failsKey);
  await getRedis().expire(failsKey, ENTRY_TTL_SEC);
  const backoff = Math.min(
    BASE_BACKOFF_MS * Math.pow(2, fails),
    MAX_BACKOFF_MS,
  );
  const nextAllowedAt = Date.now() + backoff;
  await getRedis().set(nextKey, String(nextAllowedAt), 'EX', ENTRY_TTL_SEC);
}

export async function rateLimitClear(key: string): Promise<void> {
  const { failsKey, nextKey } = buildKey(key);
  await getRedis().del(failsKey, nextKey);
}

export async function fixedWindowRateLimit(
  key: string,
  limit: number,
  windowSec: number,
): Promise<{ allowed: boolean; retryAfterSec: number; unavailable?: boolean }> {
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const bucket = Math.floor(nowSec / windowSec);
    const redisKey = `fwrl:${key}:${bucket}`;
    const redis = getRedis();
    const count = Number(
      await redis.eval(
        `local count = redis.call('INCR', KEYS[1])
       if count == 1 or redis.call('TTL', KEYS[1]) < 0 then
         redis.call('EXPIRE', KEYS[1], ARGV[1])
       end
       return count`,
        1,
        redisKey,
        windowSec,
      ),
    );
    if (!Number.isSafeInteger(count) || count < 1) {
      return { allowed: false, retryAfterSec: 5, unavailable: true };
    }
    if (count > limit) {
      return {
        allowed: false,
        retryAfterSec: windowSec - (nowSec % windowSec),
      };
    }
    return { allowed: true, retryAfterSec: 0 };
  } catch {
    return { allowed: false, retryAfterSec: 5, unavailable: true };
  }
}
