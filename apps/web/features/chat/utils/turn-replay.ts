import type { ChatSessionStreamEvent } from '@fateclaw/contracts/chat';
export type TurnEvent = Exclude<ChatSessionStreamEvent, { type: 'connected' }>;
export interface ReplySnapshot {
  message?: import('@fateclaw/contracts/chat').MessageDto | null;
  request_id: string;
  epoch: number;
  state: string;
  events: TurnEvent[];
}

// A single cursor is local to a single request and session visit. Public
// text is a cumulative snapshot, so gaps need no second model invocation.
export function replayCursor(id: string, apply: (event: TurnEvent) => void) {
  let high = 0,
    epoch = 0,
    closed = false;
  let waiting: TurnEvent[] | undefined;
  function accept(e: TurnEvent) {
    if (closed || e.requestId !== id) return;
    const generation = e.epoch ?? 0;
    if (generation < epoch) return;
    if (generation > epoch) {
      epoch = generation;
      high = 0;
    }
    if (e.sequence !== undefined) {
      if (e.sequence <= high) return;
      high = e.sequence;
    }
    if (e.type === 'final' || e.type === 'error') closed = true;
    apply(e);
  }
  return {
    id,
    receive(event: TurnEvent) {
      if (waiting && waiting.length < 512) waiting.push(event);
      else accept(event);
    },
    async resume(
      read: (after: number, epoch: number) => Promise<ReplySnapshot>,
      onFinal: () => void,
    ) {
      if (waiting || closed) return;
      const buffer: TurnEvent[] = [];
      waiting = buffer;
      let saved: ReplySnapshot | undefined;
      try {
        saved = await read(high, epoch);
      } catch {
        /* ordinary message polling remains available */
      } finally {
        waiting = undefined;
      }
      if (closed) return;
      // Select the current lease before replay. A previous worker's late
      // terminal event cannot close a replacement worker's stream.
      const generation = Math.max(
        epoch,
        saved?.request_id === id ? saved.epoch : 0,
        ...buffer.map((event) =>
          event.requestId === id ? (event.epoch ?? 0) : 0,
        ),
      );
      if (generation > epoch) {
        epoch = generation;
        high = 0;
      }
      if (saved?.request_id === id && saved.epoch === epoch) {
        if (saved.state === 'completed') {
          closed = true;
          onFinal();
          return;
        }
        buffer.push(...saved.events);
      }
      buffer.sort(
        (a, b) =>
          (a.epoch ?? 0) - (b.epoch ?? 0) ||
          (a.sequence ?? 0) - (b.sequence ?? 0),
      );
      for (const event of buffer) accept(event);
    },
    close() {
      closed = true;
    },
  };
}
