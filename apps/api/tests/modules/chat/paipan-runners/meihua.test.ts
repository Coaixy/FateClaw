import { afterEach, expect, it, vi } from 'vitest';
import { qiGuaByCounts, qiGuaByTrigrams } from 'meihua-ts-lib';
import { runMeihuaPaipan } from '#modules/chat/paipan-runners/meihua';

afterEach(() => {
  vi.useRealTimers();
});

it('records the calendar when a count or trigram chart is cast without changing its hexagrams', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 26, 9, 49));
  const timed = await runMeihuaPaipan({
    method: 'time',
    datetime: '2026-12-26 09:49',
  });
  expect(timed.time?.solar.text).toContain('09:49');
  const numbers = { upper: 3, lower: 4, moving: 2 };
  const counts = await runMeihuaPaipan({
    method: 'counts',
    datetime: '2026-12-26 09:49',
    ...numbers,
  });
  expect(counts).toEqual({
    ...qiGuaByCounts({ method: 'number', ...numbers }),
    method: 'counts',
    time: timed.time,
  });
  const trigrams = await runMeihuaPaipan({
    method: 'trigrams',
    datetime: '2026-12-26 09:49',
    upperTrigram: '震',
    lowerTrigram: '离',
    movingLine: 4,
  });
  expect(trigrams).toEqual({
    ...qiGuaByTrigrams({ upper: '震', lower: '离', movingLine: 4 }),
    method: 'trigrams',
    time: timed.time,
  });
});
