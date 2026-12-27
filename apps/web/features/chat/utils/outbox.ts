import { useSyncExternalStore, useMemo } from 'react';
import type { ChatSessionSendOptions } from '../api';
export type Unconfirmed = {
  id: string;
  content: string;
  options?: ChatSessionSendOptions;
  created: number;
};
export class ReceiptPending extends Error {
  constructor() {
    super('发送状态未确认。请核对后再试。');
  }
}
const records = new Map<string, string>();
const listeners = new Set<() => void>();
const keyFor = (user: string, session: string) =>
  'letfate:outbox:' + JSON.stringify([user, session]);
function read(key: string) {
  const cached = records.get(key);
  if (cached) return cached;
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}
function parse(raw: string): Unconfirmed | undefined {
  try {
    const data = raw ? JSON.parse(raw) : null;
    if (
      data &&
      typeof data.content === 'string' &&
      typeof data.id === 'string' &&
      Number.isFinite(data.created) &&
      Date.now() - data.created < 86400000
    )
      return data;
  } catch {
    /* Not a recoverable local record. */
  }
}
export function pendingSend(user: string | undefined, session: string) {
  if (user && session) return parse(read(keyFor(user, session)));
}
export function storeSend(user: string, session: string, record: Unconfirmed) {
  const k = keyFor(user, session);
  const raw = JSON.stringify(record);
  records.set(k, raw);
  try {
    sessionStorage.setItem(k, raw);
  } catch {
    /* Tab memory remains usable. */
  }
  listeners.forEach((l) => l());
}
export function clearSend(user: string, session: string, id: string) {
  const k = keyFor(user, session);
  if (pendingSend(user, session)?.id !== id) return;
  records.delete(k);
  try {
    sessionStorage.removeItem(k);
  } catch {
    records.set(k, 'null');
  }
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function usePendingSend(user: string | undefined, session: string) {
  const key = user && session ? keyFor(user, session) : '';
  const raw = useSyncExternalStore(
    subscribe,
    () => (key ? read(key) : ''),
    () => '',
  );
  return useMemo(() => parse(raw), [raw]);
}
