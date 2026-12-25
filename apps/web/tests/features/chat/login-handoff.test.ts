import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  bindLoginDraft,
  clearLoginDraft,
  stageLoginDraft,
  takeLoginDraft,
} from '@/features/chat/login-handoff';

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key),
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

it('recovers a guest preview only on the next login, once', () => {
  stageLoginDraft('问题', {
    previewId: 'reference',
    expiresAt: new Date(Date.now() + 30000).toISOString(),
  });
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-1')).toMatchObject({
    question: '问题',
    previewId: 'reference',
  });
  expect(takeLoginDraft('user-1')).toBeNull();
});
it('discards handoffs on expiry, logout, unbound or different login', () => {
  stageLoginDraft('expired', {
    previewId: 'ref',
    expiresAt: new Date(0).toISOString(),
  });
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-1')).toBeNull();
  stageLoginDraft('unbound');
  expect(takeLoginDraft('user-1')).toBeNull();
  stageLoginDraft('other');
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-2')).toBeNull();
  stageLoginDraft('logout');
  bindLoginDraft('user-1');
  clearLoginDraft();
  expect(takeLoginDraft('user-1')).toBeNull();
});
