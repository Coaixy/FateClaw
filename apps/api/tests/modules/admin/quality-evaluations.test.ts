import { it, expect } from 'vitest';
import { checkQualitySample } from '#modules/admin/quality-evaluations';
const sample = {
  input: { method: 'manual', yao: '688878', datetime: '2026-12-23 10:30' },
  engine: 'v2-20261227',
  receipt: '957eaab390965fd4eb4de39a86050c2808f6f9a05dc2a912bd7e40e897469e93',
  facts: '本卦：比 · 变卦：屯 · 初爻动',
};
it('validates receipts and claims and never passes missing data', async () => {
  const test = (props: Partial<typeof sample>) =>
    checkQualitySample('iching-paipan', { ...sample, ...props });
  expect(await test({})).toBe(true);
  expect(await test({ facts: '变卦为家人。' })).toBe(false);
  expect(await test({ receipt: '0'.repeat(64) })).toBe(false);
  expect(await test({ engine: 'obsolete' })).toBe(false);
  expect(await checkQualitySample('iching-paipan', {})).toBeNull();
  expect(await checkQualitySample('unsupported', sample)).toBeNull();
});
