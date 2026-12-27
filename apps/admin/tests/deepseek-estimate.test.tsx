import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DeepSeekEstimate } from '../components/billing/deepseek-estimate';
import { cny } from '../components/billing/cost-values';
it.each([
  [null, '—'],
  [0, '¥0.00'],
  [0.00000002, '¥0.00000002'],
  [0.002775, '¥0.002775'],
  [1.8093, '¥1.81'],
  [12520, '¥12,520.00'],
] as const)(
  'displays small cost amounts without rounding to zero (%s)',
  (amount, formatted) => {
    expect(cny(amount)).toBe(formatted);
  },
);
it('displays totals, trend, distribution and daily results without a pricing guide or formula', () => {
  const row = { label: '2026-12-27', amount: 1.8093, calls: 149 };
  const html = renderToStaticMarkup(
    <DeepSeekEstimate
      data={{
        amount: 1.8093,
        days: 30,
        daily: 0.06031,
        average: 1.8093 / 149,
        calls: 149,
        series: [{ label: '2026-12-26', amount: 0, calls: 0 }, row],
        hourly: [],
        models: [{ ...row, label: 'deepseek-v4.1-flash' }],
        purposes: [{ ...row, label: 'chat' }],
      }}
    />,
  );
  for (const value of [
    '预估总成本',
    '¥1.81',
    '¥0.0603',
    '¥0.0121',
    '149',
    '变化趋势',
    '成本分布',
    'V4.1 Flash',
    '每日汇总',
  ])
    expect(html).toContain(value);
  expect(html).not.toMatch(
    /<details|href=|<p>|估算方法|单价|Token|缓存|价格表|计价|凭证|采购|公式|参考价|NaN|Infinity/,
  );
});
it('keeps missing data distinct from a free call', () => {
  const html = renderToStaticMarkup(
    <DeepSeekEstimate
      data={{
        amount: null,
        days: 1,
        daily: null,
        average: null,
        calls: 0,
        series: [{ label: '00:00', calls: 0, amount: 0 }],
        hourly: [],
        models: [],
        purposes: [],
      }}
    />,
  );
  expect(html).toContain('—');
  expect(html).not.toMatch(/¥0|NaN|Infinity/);
});
