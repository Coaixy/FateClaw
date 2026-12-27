import { parentPort } from 'node:worker_threads';
import { getPaipanRegistryEntry } from './paipan-registry.js';

// Math only. The caller has already authorized and validated the input.
// The pool assigns at most one chart at a time to this JS isolate.
parentPort?.on(
  'message',
  async ({
    id,
    chart,
    input,
  }: {
    id: number;
    chart: string;
    input: Record<string, unknown>;
  }) => {
    try {
      const entry = getPaipanRegistryEntry(chart);
      if (!entry?.runner) throw new Error('盘种不可用');
      const data = await entry.runner(input);
      parentPort!.postMessage({ id, data });
    } catch (e) {
      parentPort!.postMessage({
        id,
        error: e instanceof Error ? e.message.slice(0, 250) : '未能完成排盘',
      });
    }
  },
);
