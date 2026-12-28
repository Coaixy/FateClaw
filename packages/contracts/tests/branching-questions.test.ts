import { describe, expect, it } from 'vitest';
import {
  formatChartAnswer,
  nativeChatQuestions,
  resolveQuestionAnswers,
  questionPath,
} from '../src/chat/index.js';

const raw = [
  {
    title: '你已有排好的盘面，还是需要我按生辰起盘？',
    options: [
      '需要你按生辰起盘',
      '我有现成盘面，稍后发给你',
      '不用生辰，改起一卦问财',
    ],
  },
  {
    title: '你的出生年月日和出生时间（几点）是？出生在哪个城市？',
    when: { question: 1, options: [1] },
  },
  {
    title: '你的性别是？',
    when: { question: 1, options: [1] },
    options: ['男', '女'],
  },
];
const choose = (question: number, ...options: number[]) => ({
  question,
  options,
  text: '',
});
const write = (question: number, text: string) => ({
  question,
  text,
  options: [],
});

describe('conditional question paths', () => {
  it('only asks birth date and gender when the user selected birth data in a structured form', () => {
    const form = nativeChatQuestions(raw)!;
    expect(form[1].when).toEqual({ question: 1, options: [1] });
    expect(form[2].when).toEqual({ question: 1, options: [1] });
    expect(questionPath(form, [choose(1, 1)])).toEqual([0, 1, 2]);
    for (const n of [2, 3]) {
      const response = choose(1, n);
      expect(resolveQuestionAnswers(form, [response])).toMatchObject({
        path: [0],
        content: raw[0].options![n - 1],
      });
      expect(
        resolveQuestionAnswers(form, [response, write(2, '无'), choose(3, 1)]),
      ).toBeUndefined();
    }
    expect(questionPath(form, [write(1, '不用生辰，改起一卦问财')])).toEqual([
      0,
    ]);
    expect(questionPath(form, [write(1, '请按生辰起盘')])).toEqual([0]);
    expect(questionPath(form, [write(1, '需要你按生辰起盘')])).toEqual([
      0, 1, 2,
    ]);
  });
  it('respects a narrower explicit condition without accepting a request for birth details after a refusal', () => {
    const form = nativeChatQuestions([
      { title: '你想生成哪种命盘？', options: ['八字', '紫微', '不用生成'] },
      { title: '出生时间？', when: { question: 1, options: [1] } },
      { title: '性别？', when: { question: 1, options: [1, 2] } },
    ])!;
    expect(questionPath(form, [choose(1, 1)])).toEqual([0, 1, 2]);
    expect(questionPath(form, [choose(1, 2)])).toEqual([0, 2]);
    expect(questionPath(form, [write(1, '紫微')])).toEqual([0, 2]);
    expect(questionPath(form, [choose(1, 3)])).toEqual([0]);
    expect(questionPath(form, [write(1, '不用生成')])).toEqual([0]);
    const generic = nativeChatQuestions([
      { title: '是否需要生成？', options: ['生成', '不生成'] },
      { title: '你出生在哪儿？', when: { question: 1, options: [1] } },
    ])!;
    expect(questionPath(generic, [choose(1, 2)])).toEqual([0]);
    expect(questionPath(generic, [choose(1, 1)])).toEqual([0, 1]);
  });
  it('supports a multi-select parent, direct jump to the third question and nested gates', () => {
    const form = nativeChatQuestions([
      { title: '哪些部分？', multiple: true, options: ['学习', '工作'] },
      { title: '哪个专业？', when: { question: 1, options: [1] } },
      { title: '什么行业？', when: { question: 1, options: [2] } },
    ])!;
    expect(questionPath(form, [choose(1, 2)])).toEqual([0, 2]);
    expect(questionPath(form, [choose(1, 1, 2)])).toEqual([0, 1, 2]);
    expect(
      resolveQuestionAnswers(form, [choose(1, 2), write(3, '建筑')])?.content,
    ).toBe('哪些部分（可多选）？ 工作\n什么行业？ 建筑');
    expect(
      resolveQuestionAnswers(form, [choose(1, 2), choose(2, 1)]),
    ).toBeUndefined();
    const nested = nativeChatQuestions([
      { title: '有工作吗？', options: ['有', '没有'] },
      {
        title: '在试用期吗？',
        options: ['是', '否'],
        when: { question: 1, options: [1] },
      },
      { title: '到哪一天？', when: { question: 2, options: [1] } },
    ])!;
    expect(questionPath(nested, [choose(1, 2), choose(2, 1)])).toEqual([0]);
  });
  it.each([
    { question: 2, options: [1] },
    { question: 1, options: [] },
    { question: 1, options: [4] },
    { question: 0, options: [1] },
    { question: 1, options: [1, 1] },
  ])('rejects invalid gates %j', (when) => {
    expect(
      nativeChatQuestions([raw[0], { title: '下一题？', when }]),
    ).toBeUndefined();
  });
  it.each([
    '不用生成',
    '按生辰起盘',
    'Skip the chart',
    '排一个奇门盘',
    '任意文案',
  ])('conditions are independent of the words used in a label: %s', (label) => {
    const form = nativeChatQuestions([
      { title: '选哪个？', options: ['A', label] },
      { title: '额外资料？', when: { question: 1, options: [1] } },
      { title: '你的性别？', when: { question: 1, options: [2] } },
    ])!;
    expect(questionPath(form, [choose(1, 2)])).toEqual([0, 2]);
    expect(
      resolveQuestionAnswers(form, [choose(1, 2), write(3, '不回答')])?.values,
    ).toEqual([label, '不回答']);
  });
  it('never infers hidden fields from a title without a when clause', () => {
    const form = nativeChatQuestions([
      { title: '是否需要生成？', options: ['生成', '不生成'] },
      { title: '你出生在哪儿？' },
    ])!;
    expect(form[1].when).toBeUndefined();
  });
  it.each([
    { field: 'unknown' },
    { field: 'year', options: ['A', 'B'] },
    { field: 'numbers', multiple: true },
  ])('rejects malformed controls %j', (field) => {
    expect(
      nativeChatQuestions([{ title: '输入信息？', ...field }]),
    ).toBeUndefined();
  });
  it.each([
    ['numbers', '38 72 19', true],
    ['numbers', '38 72', false],
    ['numbers', '38 72 -9', false],
    ['numbers', '1e3 2 3', false],
    ['year', '2024', true],
    ['year', '2024年', false],
    ['year', '0000', false],
  ] as const)(
    'checks only the declared %s control with %s',
    (field, text, ok) => {
      const form = nativeChatQuestions([{ title: '请填写？', field }])!;
      const result = resolveQuestionAnswers(form, [write(1, text)]);
      expect(Boolean(result)).toBe(ok);
      expect(
        resolveQuestionAnswers(nativeChatQuestions([{ title: '请填写？' }])!, [
          write(1, text),
        ])?.content,
      ).toBe(text);
    },
  );
});

it('formats chart replies in a stable order while retaining the exact input for casting', () => {
  const questions = nativeChatQuestions([
    { field: 'bazi-paipan', title: '填写八字' },
  ])!;
  const input = JSON.stringify({
    minute: 0,
    zishiMode: 'early',
    childLimitMode: 'default',
    solarDate: '1990-06-15',
    hour: 12,
    gender: '女',
  });
  const result = resolveQuestionAnswers(questions, [write(1, input)]);
  expect(result?.values).toEqual([input]);
  expect(result?.content).toBe(
    '八字 · 公历 1990-06-15 12:00，性别 女，子时换日 按次日，起运 默认算法',
  );
  expect(
    formatChartAnswer(
      'ziwei-paipan',
      JSON.stringify({
        gender: 'male',
        solarDate: '2000-01-02',
        hour: 0,
        dayDivide: 'current',
        fixLeap: false,
        horoscope: { date: '2026-12-28', scopes: ['decadal', 'yearly'] },
      }),
    ),
  ).toBe(
    '紫微斗数 · 公历 2000-01-02 00:00，性别 男，晚子时 按当日，闰月修正 关闭，运盘 2026-12-28 大限、流年',
  );
});

it.each([
  'bazi-paipan',
  'ziwei-paipan',
  'iching-paipan',
  'jingzhan-paipan',
  'qimen-paipan',
  'liuren-paipan',
  'meihua-paipan',
])('accepts a structured, visible %s answer', (field) => {
  const q = nativeChatQuestions([{ field, title: '填写排盘参数' }])!;
  const text = JSON.stringify(
    field === 'bazi-paipan' || field === 'ziwei-paipan'
      ? { gender: '女', solarDate: '2000-02-29', hour: 22 }
      : field === 'iching-paipan' || field === 'jingzhan-paipan'
        ? { method: 'manual', yao: '688878' }
        : {},
  );
  const result = resolveQuestionAnswers(q, [
    { question: 1, options: [], text },
  ]);
  expect(result?.values).toEqual([text]);
  expect(result?.content).not.toContain('{');
  expect(
    resolveQuestionAnswers(q, [
      { question: 1, options: [], text: '{"datetime":"2026-02-29 12:00"}' },
    ]),
  ).toBeUndefined();
});
