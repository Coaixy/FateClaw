// @vitest-environment jsdom
import { act, type PropsWithChildren } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { SharedChatSessionView } from '@/components/ai-chat/shared-chat-session-view';
import { chatSessionsApi, type SharedChatSession } from '@/features/chat/api';
import { I18nProvider } from '@/lib/i18n';

const query = new URLSearchParams();
vi.mock('next/navigation', () => ({ useSearchParams: () => query }));
vi.mock('@/components/app-shell', () => ({
  AppShell: ({
    children,
    requireAuth,
  }: PropsWithChildren<{ requireAuth: boolean }>) =>
    requireAuth === false ? children : null,
}));
vi.mock('@/features/chat/api', () => ({
  chatSessionsApi: { shared: vi.fn() },
}));

let root: Root;
let host: HTMLElement;
const sample: SharedChatSession = {
  id: 's1',
  title: '周五复试',
  updated_at: '2026-12-25T12:00:00Z',
  created_at: '2026-12-25T12:00:00Z',
  messages: [],
};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
async function show(token: string) {
  query.set('token', token);
  await act(async () =>
    root.render(
      <I18nProvider locale="zh-CN">
        <SharedChatSessionView />
      </I18nProvider>,
    ),
  );
}
it('supports guest reading and distinguishes an empty conversation from an incomplete link', async () => {
  await show('');
  expect(chatSessionsApi.shared).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    '分享链接不完整',
  );
  vi.mocked(chatSessionsApi.shared).mockResolvedValueOnce(sample);
  await show('valid');
  expect(host.querySelector('h1')?.textContent).toBe(sample.title);
  expect(host.textContent).toContain('这条分享里还没有消息');
  expect(host.querySelector('textarea')).toBeNull();
});
it('cancels an earlier request and never shows its title on another link', async () => {
  const pending = Promise.withResolvers<SharedChatSession>();
  const shared = vi.mocked(chatSessionsApi.shared);
  shared
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('gone'));
  await show('first');
  const signal = shared.mock.calls[0][1]?.signal;
  await show('second');
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(sample));
  expect(host.textContent).not.toContain(sample.title);
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(
    '暂时无法打开这条分享',
  );
});
