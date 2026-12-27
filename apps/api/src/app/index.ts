import { startChartCalculators } from '#modules/chat/paipan-runtime';
import { superviseExecutor } from './executor-supervisor.js';
import { pathToFileURL } from 'url';

import { startApiServer } from '#interfaces/http/server';
import {
  initDatabase,
  closeDatabase,
  attachDatabase,
} from '#infrastructure/db';
import { runRuntimeUpgrades } from '#runtime/runtime-upgrades';
import { connectRedis, disconnectRedis } from '#infrastructure/redis';
import { startRetentionWorker, stopRetentionWorker } from '#runtime/retention';
import {
  startBillingSweepWorker,
  stopBillingSweepWorker,
} from '#runtime/billing-sweeper';
import { logger } from '#infrastructure/logger';
import {
  startServiceStatusWorker,
  stopServiceStatusWorker,
} from '#runtime/service-status-worker';
import { seedOfficialSkillsFromRegistry } from '#infrastructure/paths';
import { startMemoryWorker, stopMemoryWorker } from '#runtime/memory-worker';

export async function main(): Promise<void> {
  logger.info('FateClaw 启动中...');

  if (process.env.LETFATE_RECOVERY) {
    if (process.env.LETFATE_RECOVERY !== 'read-only')
      throw new Error('未知的回退模式，已暂停启动');
    const db = attachDatabase(true);
    const {
      rows: [status],
    } = await db.query('SHOW default_transaction_read_only');
    if (status.default_transaction_read_only !== 'on')
      throw new Error('回退连接未进入只读状态');
    const server = await startApiServer(true);
    logger.info('LetFate 只读维护模式，未启动迁移、执行器或后台写入');
    const stop = async () => {
      await server.close();
      await closeDatabase();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return;
  }
  await initDatabase();
  logger.info('数据库已初始化（PostgreSQL）');

  await seedOfficialSkillsFromRegistry();

  await connectRedis();
  logger.info('Redis 已连接');

  await runRuntimeUpgrades();
  const stopCharts = startChartCalculators();
  const stopExecutor = await superviseExecutor();

  // 启动数据保留策略后台任务（定时清理过期 trace_events）
  startRetentionWorker();
  // 启动计费兜底扫描任务（补结算取消/超时/重启遗留的未结算预留，防漏收）
  startBillingSweepWorker();
  startServiceStatusWorker();
  startMemoryWorker();

  await startApiServer();

  // 统一的优雅退出：SIGINT / SIGTERM / 显式 exit 都走同一条路径，
  // 顺序释放：进程 → 后台任务 → Redis → DB
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, '开始优雅退出');
    try {
      await stopExecutor();
      await stopCharts();
      await stopServiceStatusWorker();
      await stopMemoryWorker();
      stopRetentionWorker();
      stopBillingSweepWorker();
      await disconnectRedis();
      await closeDatabase();
      logger.info('优雅退出完成');
    } catch (err) {
      logger.error({ err }, '优雅退出过程出错');
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  logger.info('FateClaw 运行中');
}

const isDirectRun =
  process.argv[1] != null &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectRun) {
  main().catch((err) => {
    logger.error({ err }, '致命错误');
    process.exit(1);
  });
}
