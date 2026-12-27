import { afterEach, it, describe, expect, vi } from 'vitest';
import {
  replayCursor,
  type TurnEvent,
  type ReplySnapshot,
} from '@/features/chat/utils/turn-replay';
import {
  beginSubmission,
  acknowledgeSubmission,
} from '@/features/chat/utils/submission';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function event(
  sequence: number,
  epoch = 1,
  type = 'assistant_delta',
  requestId = 'a',
) {
  return {
    type,
    sequence,
    epoch,
    requestId,
    snapshot: String(sequence),
    turnIndex: 1,
    delta: '',
  } as TurnEvent;
}
function pendingRead() {
  let finish!: (snapshot: ReplySnapshot) => void;
  const promise = new Promise<ReplySnapshot>((resolve) => {
    finish = resolve;
  });
  return { finish, read: async () => promise };
}
afterEach(() => vi.restoreAllMocks());
describe('shared turn recovery', () => {
  it('merges persisted actions before live deltas, rejects cross-request events and closes once', async () => {
    const seen: number[] = [];
    const c = replayCursor('a', (e) => seen.push(e.sequence!));
    const { read, finish } = pendingRead();
    const done = vi.fn();
    const resumed = c.resume(read, done);
    c.receive(event(4));
    c.receive(event(2));
    c.receive(event(33, 1, 'final', 'b'));
    c.receive(event(4));
    finish({
      request_id: 'a',
      epoch: 1,
      state: 'running',
      events: [event(2), event(1), event(3)],
    });
    await resumed;
    c.receive(event(5, 1, 'final'));
    c.receive(event(6, 1, 'final'));
    c.receive(event(7));
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(done).not.toHaveBeenCalled();
  });
  it('drops an earlier lease and its terminal event even when they arrive before a fresh snapshot', async () => {
    const apply = vi.fn(),
      done = vi.fn();
    const c = replayCursor('a', apply);
    const { read, finish } = pendingRead();
    const resumed = c.resume(read, done);
    c.receive(event(99, 1, 'final'));
    finish({
      request_id: 'a',
      state: 'running',
      epoch: 2,
      events: [event(1, 2)],
    });
    await resumed;
    c.receive(event(99, 1));
    c.receive(event(2, 2));
    expect(apply.mock.calls.map((x) => x[0].sequence)).toEqual([1, 2]);
    const replay = vi.fn(async () => ({
      request_id: 'a',
      epoch: 2,
      state: 'completed',
      events: [],
    }));
    await c.resume(replay, done);
    await c.resume(replay, done);
    expect(replay).toHaveBeenCalledWith(2, 2);
    expect(done).toHaveBeenCalledOnce();
  });
  it('retains events after a failed snapshot and discards late work on a session switch', async () => {
    const apply = vi.fn(),
      done = vi.fn();
    const c = replayCursor('a', apply);
    const pending = c.resume(async () => {
      throw new Error('offline');
    }, done);
    c.receive(event(2));
    await pending;
    const { read, finish } = pendingRead();
    const next = c.resume(read, done);
    c.receive(event(3));
    c.close();
    finish({ request_id: 'a', state: 'completed', epoch: 1, events: [] });
    await next;
    expect(apply).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
  });
  it('R01 reuses a pending id until receipt without persisting the question', async () => {
    const tab = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (k: string) => tab.get(k),
      setItem: (k: string, v: string) => tab.set(k, v),
      removeItem: (k: string) => tab.delete(k),
    });
    const prompt = '六爻报数 38 72 19';
    const key = await beginSubmission('owner', 's', prompt);
    expect(key).toBeTruthy();
    expect([...tab.values()].join('')).not.toContain(prompt);
    expect(await beginSubmission('other', 's', prompt)).not.toBe(key);
    expect(await beginSubmission('owner', 's2', prompt)).not.toBe(key);
    expect(await beginSubmission('owner', 's', prompt)).toBe(key);
    vi.resetModules();
    const restored = await import('@/features/chat/utils/submission');
    expect(await restored.beginSubmission('owner', 's', prompt)).toBe(key);
    const next = await restored.beginSubmission('owner', 's', prompt + ' 追问');
    expect(next).not.toBe(key);
    restored.acknowledgeSubmission('owner', 's', key);
    expect(await restored.beginSubmission('owner', 's', prompt + ' 追问')).toBe(
      next,
    );
    restored.acknowledgeSubmission('owner', 's', next);
    expect(
      await restored.beginSubmission('owner', 's', prompt + ' 追问'),
    ).not.toBe(next);
    acknowledgeSubmission('owner', 's', key);
  });
});
