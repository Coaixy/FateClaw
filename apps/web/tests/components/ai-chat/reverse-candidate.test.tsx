// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { BaziFlow } from '@/components/ai-chat/paipan-flows/flows/bazi-flow';
import { PAIPAN_FLOW_HELPERS as helpers } from '@/components/ai-chat/paipan-sheet-helpers';
import { I18nProvider } from '@/lib/i18n';
import { paipanApi } from '@/features/paipan/api';
it('drops a stale candidate and ignores a late response after editing a pillar', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const div = document.createElement('div'),
    root = createRoot(div),
    change = vi.fn();
  const task =
    Promise.withResolvers<
      Awaited<ReturnType<typeof paipanApi.ganzhiReverse>>
    >();
  vi.spyOn(paipanApi, 'ganzhiReverse').mockImplementation(() => task.promise);
  try {
    await act(async () =>
      root.render(
        <I18nProvider locale="zh-CN">
          <BaziFlow
            {...({
              draft: {},
              helpers,
              onManyChanges: change,
              fieldKit: {
                DateField: () => null,
                TimeField: () => null,
                ChoiceGrid: () => null,
              },
            } as unknown as Parameters<typeof BaziFlow>[0])}
          />
        </I18nProvider>,
      ),
    );
    await act(async () =>
      div.querySelector<HTMLInputElement>('input[value=ganzhi]')!.click(),
    );
    const fill = async (index: number, value: string) =>
      act(async () => {
        const field = div.querySelectorAll('input[placeholder]')[index];
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    for (const [idx, val] of ['丙午', '庚子', '乙亥', '己卯'].entries())
      await fill(idx, val);
    await act(async () =>
      div.querySelector<HTMLButtonElement>('button')!.click(),
    );
    expect(paipanApi.ganzhiReverse).toHaveBeenCalledOnce();
    await fill(3, '辛巳');
    await act(async () =>
      task.resolve({
        matches: [{ solar: '', year: 2026, month: 12, day: 27, hour: 6 }],
        total: 1,
      } as Awaited<ReturnType<typeof paipanApi.ganzhiReverse>>),
    );
    expect(div.textContent).not.toContain('06:00');
    expect(change.mock.calls.at(-1)?.[0]).toContainEqual({
      path: ['hour'],
      value: undefined,
    });
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
