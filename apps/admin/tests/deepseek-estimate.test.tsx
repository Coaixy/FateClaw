import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DeepSeekEstimate } from '../components/billing/deepseek-estimate';

it.each([
  [null, '—'],
  [0, '¥0.00'],
  [0.00000002, '¥0.00000002'],
  [0.002775, '¥0.002775'],
  [1.8093, '¥1.81'],
  [12520, '¥12,520.00'],
] as const)(
  'presents only the period and the DeepSeek result for %s',
  (amount, formatted) => {
    const html = renderToStaticMarkup(<DeepSeekEstimate amount={amount} />);
    expect(html.replace(/<[^>]*>/g, '')).toBe(
      '近 30 天 · DeepSeek 预估成本' + formatted,
    );
    expect(html).not.toMatch(/title=|href=|<details|<button|<small/);
  },
);
