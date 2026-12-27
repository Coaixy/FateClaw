import { it, expect } from 'vitest';
import { projectHistory } from '#runtime/turns/context';
const pair = (n: number) => ({
  id: String(n),
  asked: new Date(n * 100),
  answered: new Date(n * 100 + 10),
  question: '问题' + n,
  answer: '回答' + n,
});
it('keeps form evidence and selected-chart exchanges in chronological order within a bounded history', () => {
  const rows = Array.from({ length: 50 }, (_, i) => ({
    ...pair(50 - i),
    answer: '答复'.repeat(90),
  }));
  const r = projectHistory(
    [...rows, { ...pair(-1), priority: 1 }, { ...pair(0), priority: 2 }],
    800,
  );
  const values = r.history.map((x) => x.content);
  expect(values.slice(0, 4)).toEqual(['问题-1', '回答-1', '问题0', '回答0']);
  expect(values).toContain('问题50');
  expect(values.join('').length).toBeLessThanOrEqual(800);
  expect(r.summary.length).toBeLessThanOrEqual(160);
});
it('an oversized pair preserves both ends without crowding out the next exchange', () => {
  const r = projectHistory(
    [{ ...pair(2), answer: '开头' + '长'.repeat(5000) + '结尾' }, pair(1)],
    2000,
  );
  expect(r.history).toHaveLength(4);
  expect(r.history.at(-1)?.content).toMatch(/^开头.*….*结尾$/);
});
