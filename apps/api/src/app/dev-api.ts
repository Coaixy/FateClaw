import { superviseExecutor } from './executor-supervisor.js';
import { startChartCalculators } from '#modules/chat/paipan-runtime';
import { startApiServer } from '#interfaces/http/server';
import { initDatabase, closeDatabase } from '#infrastructure/db';
import { connectRedis, disconnectRedis } from '#infrastructure/redis';
import { logger } from '#infrastructure/logger';
import { seedOfficialSkillsFromRegistry } from '#infrastructure/paths';

async function main(): Promise<void> {
  logger.info('API-only 开发模式启动中...');

  await initDatabase();
  logger.info('数据库已连接');

  await seedOfficialSkillsFromRegistry();

  await connectRedis();
  logger.info('Redis 已连接');

  const stopCharts = startChartCalculators();
  const stopExecutor = await superviseExecutor();
  await startApiServer();
  logger.info('API 和共享执行器已就绪，轻量模式不启动日常后台任务');

  const shutdown = async () => {
    await stopExecutor();
    await stopCharts();
    await disconnectRedis();
    await closeDatabase();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown().catch(() => process.exit(1)));
  process.once('SIGTERM', () => shutdown().catch(() => process.exit(1)));
}

main().catch((err) => {
  logger.error({ err }, '致命错误');
  process.exit(1);
});
