// @vitest-environment jsdom
import { it, vi, expect } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Bookmark } from '@/components/ai-chat/bookmark';
const api = vi.hoisted(() => ({ bookmark: vi.fn(), changeBookmark: vi.fn() }));
vi.mock('@/features/chat/api', () => ({ chatSessionsApi: api }));
it('edits private notes under the exact version and removes only that bookmark', async () => {
  const node = document.createElement('div'),
    root = createRoot(node);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api.bookmark.mockResolvedValue({
    bookmark: { tags: ['计划'], note: '下月', revision: 7 },
  });
  try {
    await act(async () => root.render(<Bookmark session="s" id="b" />));
    expect(node.textContent).toContain('#计划');
    await act(async () => node.querySelector('button')!.click());
    expect(api.changeBookmark).toHaveBeenLastCalledWith('s', 'b', {
      tags: ['计划'],
      note: '下月',
      revision: 7,
    });
    await act(async () => node.querySelectorAll('button')[1].click());
    expect(api.changeBookmark).toHaveBeenLastCalledWith('s', 'b', {
      remove: true,
      revision: 8,
    });
    expect(node.textContent).not.toContain('#计划');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
