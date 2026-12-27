import { describe, it, expect } from 'vitest';
import {
  nativeChatQuestions,
  resolveQuestionAnswers,
} from '@fateclaw/contracts/chat';
import {
  composeAnswer,
  responseFields,
} from '@/features/chat/interactive-questions';
describe('structured chart forms', () => {
  const steps = nativeChatQuestions([
    {
      title: '这个奇门盘用哪种盘式？',
      options: ['转盘（常用时家奇门）', '鸣法飞盘'],
    },
    {
      title: '起局时间用哪一个？',
      options: ['就用现在（2026-12-26 23:30）', '我另给一个时间'],
    },
    { title: '另一个时间？', when: { question: 2, options: [2] } },
  ])!;
  const pick = (i: number) => ({ choices: [i], text: '' });
  const write = (text: string) => ({ choices: [], text });
  it('passes the choices and explicit time together across the wire', () => {
    const answers = [pick(0), pick(0)];
    const fields = responseFields(steps, answers);
    const resolved = resolveQuestionAnswers(steps, fields)!;
    expect(resolved.values).toEqual([
      '转盘（常用时家奇门）',
      '就用现在（2026-12-26 23:30）',
    ]);
    expect(composeAnswer(steps, answers)).toBe(resolved.content);
  });
  it('requires the time only on the alternate branch', () => {
    expect(composeAnswer(steps, [pick(1), pick(1)])).toBeUndefined();
    expect(
      composeAnswer(steps, [pick(1), pick(1), write('2024-02-29 9:00')]),
    ).toContain('鸣法飞盘');
    expect(
      composeAnswer(steps, [pick(0), pick(0), write('填过的时间')]),
    ).not.toContain('填过的时间');
  });
  it.each(['2024', '２０２４', '23', '明年'])(
    'validates only an explicitly typed year: %s',
    (value) => {
      const form = nativeChatQuestions([
        { title: '是哪一年？', field: 'year' },
      ])!;
      expect(composeAnswer(form, [write(value)])).toBe(
        value.length === 4 ? '2024' : undefined,
      );
    },
  );
  it.each([
    '起个卦',
    '不用生成',
    '随机给我一个六爻卦',
    '换个工作',
    '选上次那张盘',
  ])('does not rewrite a custom answer into a command: %s', (value) => {
    expect(
      composeAnswer([{ title: '想问什么？', options: [] }], [write(value)]),
    ).toBe(value);
  });
});
