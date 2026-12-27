import { describe, expect, it } from 'vitest';
import {
  nativeChatQuestions,
  formatChatQuestions,
} from '@fateclaw/contracts/chat';
import { visibleQuestionHistory } from '@/features/chat/utils/display';
import type { Message } from '@/features/chat/api';
import {
  answerText,
  composeAnswer,
  nextStep,
  replySteps,
  typedQuestionChoice,
  responseFields,
} from '@/features/chat/interactive-questions';

const choices = [
  {
    title: '你更想看什么？',
    options: [{ label: '工作', detail: '换工作' }, { label: '学业' }],
  },
  {
    title: '想了解哪些（可多选）？',
    options: [{ label: '方向' }, { label: '时机' }],
    multiple: true,
  },
  { title: '你的出生时间是几点？', options: [] },
];
const reply: Message = {
  id: 'reply',
  account_id: 'web:a',
  sender: '',
  sender_name: '',
  timestamp: '',
  is_bot_message: true,
  is_from_me: true,
  content: formatChatQuestions(choices) + '\n\n📥 1.2k · 📤 60 Finished',
  metadata: {
    kind: 'final',
    questions: choices,
    question_id: 'q',
    question_format: 'native',
  },
};
const pick = (...choices: number[]) => ({ choices, text: '' });
const write = (text: string) => ({ choices: [], text });

describe('assistant clarification turns', () => {
  it('accepts native free-text fields without guessing from prose and checks the bound visible card', () => {
    const native = {
      ...reply,
      content: '目前从事的行业？',
      metadata: {
        kind: 'final' as const,
        question_format: 'native' as const,
        question_id: 'q',
        questions: [{ title: '目前从事的行业？', options: [] }],
      },
    };
    expect(replySteps(native)).toEqual([
      { title: '目前从事的行业？', options: [] },
    ]);
    expect(replySteps({ ...native, content: '不同问题？' })).toBeUndefined();
    expect(
      replySteps({
        ...native,
        metadata: { ...native.metadata, question_id: undefined },
      }),
    ).toBeUndefined();
  });
  it('reconciles the displayed card against its bound metadata and keeps multiple answers', () => {
    expect(replySteps(reply)).toEqual(choices);
    expect(replySteps({ ...reply, content: '改写了题目？' })).toBeUndefined();
    expect(replySteps({ ...reply, is_bot_message: false })).toBeUndefined();
    const answers = [pick(1), pick(0, 1), write('中午')];
    expect(nextStep(choices, 0, answers[0])).toBe(true);
    expect(composeAnswer(choices, answers)).toBe(
      '你更想看什么？ 学业\n想了解哪些（可多选）？ 方向、时机\n你的出生时间是几点？ 中午',
    );
  });
  it.each([
    '你是想看财运还是工作？',
    '你出生在哪？',
    '选一个？\n- 起卦\n- 不用生成',
    '起卦方式？\n1. 报数\n2. 大衍',
    '1. 已排盘\n2. 已解读',
    '```xml\n<tool_call>\n```',
    'What time were you born?',
    '起一个奇门盘',
  ])('does not parse prose into an action: %s', (content) => {
    expect(
      replySteps({ ...reply, content, metadata: { kind: 'final' } }),
    ).toBeUndefined();
    expect(typedQuestionChoice({ ...reply, content }, '起卦')).toBeUndefined();
  });
  it('uses only answers on the selected question path', () => {
    const steps = nativeChatQuestions([
      { title: '怎么起卦？', options: ['报数', '大衍', '略筮'] },
      {
        title: '报三个数？',
        field: 'numbers',
        when: { question: 1, options: [1] },
      },
    ])!;
    const values = { choices: [], text: '', numbers: ['38', '72', '19'] };
    expect(responseFields(steps, [pick(0), values])).toEqual([
      { question: 1, options: [1], text: '' },
      { question: 2, options: [], text: '38 72 19' },
    ]);
    expect(composeAnswer(steps, [pick(1), values])).toBe('大衍');
    expect(answerText(steps[1], { ...values, numbers: ['1', '2', '0'] })).toBe(
      '',
    );
  });
  it('binds only typed terminal choices from the current card', () => {
    const form = nativeChatQuestions([
      { title: '接下来？', options: ['新建此盘', '换个时间', '先不起盘'] },
      { title: '起局时间？', when: { question: 1, options: [2] } },
    ])!;
    const msg = {
      ...reply,
      content: formatChatQuestions(form),
      metadata: { ...reply.metadata, questions: form },
    };
    expect(typedQuestionChoice(msg, '新建此盘')).toEqual({
      id: 'q',
      responses: [{ question: 1, options: [1], text: '' }],
    });
    expect(typedQuestionChoice(msg, '换个时间')).toBeUndefined();
    expect(typedQuestionChoice(msg, '先不起盘，换个话题')).toBeUndefined();
    expect(
      typedQuestionChoice({ ...msg, content: '改了' }, '新建此盘'),
    ).toBeUndefined();
  });
  it('only collapses the linked form and never edits an unrelated message', () => {
    const user = {
      ...reply,
      is_bot_message: false,
      metadata: { answer_to: 'q', question_path: [0, 2] },
    };
    const other = { ...reply, metadata: { kind: 'final' } };
    const history = visibleQuestionHistory([other, reply, user]);
    expect(history[0]).toBe(other);
    expect(history[1].content).toBe(choices[0].title + '\n' + choices[2].title);
    expect(history[2]).toBe(user);
  });
});

it('never binds typed text or actions to an expired or consumed card', () => {
  const questions = [
    {
      title: '使用什么方法？',
      options: [{ label: '报数' }, { label: '手动' }],
    },
  ];
  const active = {
    ...reply,
    content: formatChatQuestions(questions),
    metadata: { ...reply.metadata, questions },
  };
  expect(typedQuestionChoice(active, '报数')).toBeDefined();
  for (const status of [
    { question_state: 'expired' as const },
    { question_state: 'answered' as const },
    { question_expires_at: '2020-01-01T00:00Z' },
  ]) {
    const m = { ...active, metadata: { ...active.metadata, ...status } };
    expect(replySteps(m)).toBeUndefined();
    expect(typedQuestionChoice(m, '报数')).toBeUndefined();
  }
});
