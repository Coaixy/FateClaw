import { describe, expect, it } from 'vitest';
import {
  durableMemoryStatement,
  memoryStatementText,
} from '#modules/memory/domain';
describe('personal memory quality', () => {
  it.each([
    '我今天心情很差',
    '我的朋友在上海工作。',
    '我很焦虑因为工作和孩子。',
    '我的命盘显示我会结婚。',
    '我报数起卦 38 72 19，看看工作。',
    '我可能要搬到杭州。',
  ])('does not learn %s', (text) =>
    expect(durableMemoryStatement(text)).toBe(false),
  );
  it.each([
    '我以后希望你先说结论，再讲依据。',
    '我已经结婚了。',
    '我上个月入职了新公司。',
    '我出生于广州。',
  ])('accepts %s', (text) => expect(durableMemoryStatement(text)).toBe(true));
  it('does not propagate uncertain or third-party details into the next statement', () => {
    const saved = memoryStatementText('我的同事在杭州工作。我长期居住在北京。');
    expect(saved).not.toContain('杭州');
    expect(saved).toContain('北京');
  });
});
