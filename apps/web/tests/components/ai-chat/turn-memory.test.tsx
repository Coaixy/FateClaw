// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi } from 'vitest';
import { I18nProvider } from '@/lib/i18n';
import { TurnMemory } from '@/components/ai-chat/turn-memory';
const api = vi.hoisted(() => ({
  turn: vi.fn(),
  forget: vi.fn(),
  evidence: vi.fn(),
}));
vi.mock('@/features/memory/api', () => ({ memoryApi: api }));
it('shows only re-authorized references, then drops the item after confirmed forgetting', async () => {
  const root = createRoot(document.createElement('div'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  api.turn
    .mockResolvedValueOnce({
      excerpts: [
        {
          reference: { kind: 'item', id: 'r', revision: 4 },
          text: '已核实原话',
        },
      ],
    })
    .mockResolvedValueOnce({ excerpts: [] });
  api.evidence.mockResolvedValue({
    evidence: [
      {
        id: 'one',
        source_role: 'user',
        quote: '有效证据',
        observed_at: '2026-03-24',
        source_available: true,
      },
    ],
  });
  const click = async (label: string) =>
    act(async () =>
      Array.from(document.querySelectorAll('button'))
        .find((b) => b.textContent === label)!
        .click(),
    );
  try {
    await act(async () =>
      root.render(
        <I18nProvider locale="zh-CN">
          <TurnMemory request="aichat-local" close={vi.fn()} />
        </I18nProvider>,
      ),
    );
    expect(document.body.textContent).toContain('已核实原话');
    await click('查看来源');
    expect(document.body.textContent).toContain('有效证据');
    await click('遗忘');
    expect(api.forget).not.toHaveBeenCalled();
    await click('确认');
    expect(api.forget).toHaveBeenCalledWith('r', 4);
    expect(document.body.textContent).not.toContain('已核实原话');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
