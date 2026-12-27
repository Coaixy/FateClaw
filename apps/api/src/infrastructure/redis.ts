import crypto from 'node:crypto';

import { Redis } from 'ioredis';

import { REDIS_URL } from './config.js';
import { logger } from './logger.js';

let redis: Redis | null = null;

export async function connectRedis(): Promise<void> {
  const url = REDIS_URL || process.env.REDIS_URL;
  if (!url) {
    throw new Error('缺少 REDIS_URL 配置');
  }

  const commands = new Redis(url, {
    protocol: 2,
    maxRetriesPerRequest: 1,
    commandTimeout: 5_000,
    connectTimeout: 5_000,
    enableOfflineQueue: false,
    enableReadyCheck: true,
    lazyConnect: true,
  });

  try {
    await commands.connect();
  } catch (error) {
    commands.disconnect();
    throw error;
  }
  redis = commands;
  logger.info('Redis 已连接');
}

export function getRedis(): Redis {
  if (!redis) {
    throw new Error('Redis 尚未连接，请先调用 connectRedis()');
  }
  return redis;
}

export async function disconnectRedis(): Promise<void> {
  const commands = redis;
  redis = null;
  if (!commands) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      commands.quit(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5_000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    commands.disconnect();
  }
  logger.info('Redis 已断开');
}

export async function acquireRedisWorkerLock(
  lockKey: string,
  ttlMs: number,
): Promise<{ release: () => Promise<void> } | null> {
  const token = crypto.randomUUID();
  const acquired = await getRedis().set(lockKey, token, 'PX', ttlMs, 'NX');
  if (acquired !== 'OK') {
    return null;
  }

  return {
    release: async () => {
      await getRedis().eval(
        `if redis.call("get", KEYS[1]) == ARGV[1] then
           return redis.call("del", KEYS[1])
         end
         return 0`,
        1,
        lockKey,
        token,
      );
    },
  };
}
