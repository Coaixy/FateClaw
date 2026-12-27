import { Worker } from 'node:worker_threads';

interface Work {
  id: number;
  chart: string;
  input: Record<string, unknown>;
  until: number;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}
type Slot = { thread: Worker; task?: Work; timeout?: NodeJS.Timeout };
export function chartPool(capacity = 2) {
  const active = new Set<Slot>();
  const queue: Work[] = [];
  let counter = 0,
    closing = false;
  function complete(slot: Slot, error?: Error, value?: unknown) {
    clearTimeout(slot.timeout);
    const job = slot.task;
    slot.task = undefined;
    slot.thread.unref();
    if (error) job?.reject(error);
    else job?.resolve(value);
  }
  function retire(slot: Slot, error: Error) {
    if (!active.delete(slot)) return;
    complete(slot, error);
    void slot.thread.terminate();
    dispatch();
  }
  function open() {
    const entry = new URL(
      import.meta.url.endsWith('.ts')
        ? './chart-thread.ts'
        : './chart-thread.js',
      import.meta.url,
    );
    const slot: Slot = {
      thread: new Worker(entry, { env: { TZ: 'Asia/Shanghai' } }),
    };
    active.add(slot);
    slot.thread.on('message', ({ id, data, error }) => {
      if (id !== slot.task?.id) return;
      complete(slot, error ? new Error(error) : undefined, data);
      dispatch();
    });
    slot.thread.on('error', () => retire(slot, new Error('排盘计算未完成')));
    slot.thread.on('exit', () => retire(slot, new Error('排盘进程已退出')));
    return slot;
  }
  function dispatch() {
    while (!closing && queue.length) {
      let slot = [...active].find((x) => !x.task);
      if (!slot && active.size >= capacity) return;
      const job = queue.shift()!;
      if (job.until < Date.now()) {
        job.reject(new Error('排盘等待超时'));
        continue;
      }
      try {
        slot ??= open();
        const occupied = slot;
        slot.task = job;
        slot.thread.ref();
        slot.timeout = setTimeout(
          () => retire(occupied, new Error('排盘计算超时')),
          job.until - Date.now(),
        );
        slot.thread.postMessage({
          id: job.id,
          chart: job.chart,
          input: job.input,
        });
      } catch (e) {
        if (slot) complete(slot, new Error('无效的排盘参数'));
        else job.reject(e instanceof Error ? e : new Error('排盘服务未就绪'));
      }
    }
  }
  return {
    compute(chart: string, input: Record<string, unknown>) {
      return new Promise<unknown>((resolve, reject) => {
        if (closing || queue.length >= 16) {
          reject(new Error('排盘繁忙，请稍后重试'));
          return;
        }
        queue.push({
          id: ++counter,
          chart,
          input,
          until: Date.now() + 8000,
          resolve,
          reject,
        });
        dispatch();
      });
    },
    async close() {
      closing = true;
      for (const job of queue.splice(0))
        job.reject(new Error('排盘服务已下线'));
      await Promise.all(
        [...active].map(async (slot) => {
          active.delete(slot);
          complete(slot, new Error('排盘服务已下线'));
          await slot.thread.terminate();
        }),
      );
    },
  };
}
