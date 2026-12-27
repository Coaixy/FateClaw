import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { getPlatformModelRuntimeSettings } from '#infrastructure/repositories/config-repository';
import { logger } from '#infrastructure/logger';

let readyAt: number | undefined;
export function executorUptime() {
  return readyAt ? Math.floor((Date.now() - readyAt) / 1000) : null;
}
export async function superviseExecutor() {
  const entry = new URL(
    import.meta.url.endsWith('.ts') ? './executor.ts' : './executor.js',
    import.meta.url,
  );
  let worker: ChildProcess | undefined;
  let stopping = false;
  let restart: NodeJS.Timeout | undefined;
  function retry() {
    if (!stopping && !restart)
      restart = setTimeout(() => {
        restart = undefined;
        void spawn().catch(() => {
          logger.error('对话执行器重启失败');
          retry();
        });
      }, 2000);
  }
  async function spawn() {
    const settings = await getPlatformModelRuntimeSettings();
    const nodes = settings.nodes.filter(
      ({ model }) => model.api_key_secret_key === 'runtime:' + model.id,
    );
    if (stopping) return;
    const child = fork(entry, [], {
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    });
    worker = child;
    await new Promise<void>((resolve, reject) => {
      let ready = false;
      const timeout = setTimeout(() => child.kill('SIGKILL'), 30000);
      child.once('exit', () => {
        clearTimeout(timeout);
        if (worker === child) {
          worker = undefined;
          readyAt = undefined;
        }
        if (!ready) reject(new Error('执行器未就绪'));
        else if (!stopping) {
          logger.warn('执行器已退出，将恢复未完成的对话');
          retry();
        }
      });
      child.once('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
      child.on('message', (msg) => {
        if (msg === 'ready') {
          readyAt = Date.now();
          ready = true;
          clearTimeout(timeout);
          resolve();
        }
      });
      // The local launcher binds vendor keys in memory. Only its references
      // travel over this private parent/child pipe; never place them on argv.
      child.send({ nodes });
    });
  }
  await spawn();
  logger.info('共享对话执行器已就绪');
  return async () => {
    stopping = true;
    clearTimeout(restart);
    const child = worker;
    if (!child) return;
    const done = once(child, 'exit');
    if (child.connected) child.send('drain');
    const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
    try {
      await done;
    } finally {
      clearTimeout(timer);
    }
  };
}
