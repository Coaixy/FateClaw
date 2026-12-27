// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ShareScope } from '@/components/ai-chat/share-scope';
import { I18nProvider } from '@/lib/i18n';
const api = vi.hoisted(() => ({
  messages: vi.fn(),
  shares: vi.fn(),
  previewShare: vi.fn(),
  revokeShare: vi.fn(),
}));
vi.mock('@/features/chat/api', () => ({ chatSessionsApi: api }));
it('creates no links on open, previews the latest answer only, and requires a distinct confirmation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const create = vi.fn().mockResolvedValue({ share_token: 'local' });
  const onCreated = vi.fn();
  const m = {
    id: 'reply',
    is_bot_message: true,
    content: 'private answer',
    metadata: { kind: 'final' },
  };
  api.messages.mockResolvedValue({
    messages: [{ id: 'first', content: 'private prompt' }, m],
  });
  api.shares.mockResolvedValue([]);
  api.previewShare.mockResolvedValue({
    digest: 'reviewed',
    view: { messages: [{ ...m, content: 'public text' }] },
  });
  async function click(label: string) {
    const button = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent === label,
    );
    expect(button).toBeDefined();
    await act(async () => button!.click());
  }
  try {
    await act(async () =>
      root.render(
        <I18nProvider locale="zh-CN">
          <ShareScope
            sessionId="s"
            createShare={create}
            onClose={vi.fn()}
            onCreated={onCreated}
          />
        </I18nProvider>,
      ),
    );
    expect(document.body.textContent).not.toContain('private prompt');
    expect(create).not.toHaveBeenCalled();
    await click('预览分享（1）');
    expect(document.body.textContent).toContain('public text');
    expect(document.body.textContent).not.toContain('private answer');
    expect(create).not.toHaveBeenCalled();
    await click('确认生成链接');
    expect(create).toHaveBeenCalledWith(
      's',
      expect.objectContaining({
        message_ids: ['reply'],
        follow: false,
        include_questions: false,
        include_charts: false,
        hide_personal: true,
        days: 7,
      }),
      'reviewed',
      expect.anything(),
    );
    expect(onCreated).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
