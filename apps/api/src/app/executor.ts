import { startChartCalculators } from '#modules/chat/paipan-runtime';
import type { RunSharedTurn } from '@fateclaw/contracts/agent';
import { attachDatabase, closeDatabase } from '#infrastructure/db';
import { bindLocalModelCredentials } from '#infrastructure/repositories/config-repository';
import { connectRedis, disconnectRedis } from '#infrastructure/redis';
import { logger } from '#infrastructure/logger';
import { startTurnWorker } from '#runtime/turns/worker';

type Bindings = Parameters<typeof bindLocalModelCredentials>[1];
async function boot(nodes: Bindings) {
  const pool = attachDatabase();
  bindLocalModelCredentials(pool, nodes);
  await connectRedis();
  const engine = import.meta.url.endsWith('.ts')
    ? 'src/shared-turn.ts'
    : 'dist/shared-turn.js';
  const { runSharedTurn } = (await import(
    new URL('../../../agent-runtime/' + engine, import.meta.url).href
  )) as { runSharedTurn: RunSharedTurn };
  const stopCharts = startChartCalculators();
  const drain = await startTurnWorker(runSharedTurn);
  let closing = false;
  async function stop() {
    if (closing) return;
    closing = true;
    await drain();
    await stopCharts();
    await disconnectRedis();
    await closeDatabase();
    process.exit(0);
  }
  process.on('message', (msg) => {
    if (msg === 'drain') void stop();
  });
  process.once('SIGINT', () => void stop());
  process.once('SIGTERM', () => void stop());
  process.once('disconnect', () => void stop());
  if (!process.connected) await stop();
  process.send?.('ready');
}
process.once('message', (msg: { nodes: Bindings }) => {
  void boot(msg.nodes).catch((error) => {
    logger.error(
      { code: error?.code, type: error?.name },
      '共享对话执行器无法启动',
    );
    process.exit(1);
  });
});
