import { expect, it } from 'vitest';
import { fitTurnHistory } from '#agent/pi-runtime/turn-history';
import { historyToMessages } from '#agent/shared-turn';
import type { LlmRuntimeSnapshot } from '@fateclaw/contracts/agent';
it('budgets live input and evidence before complete pairs and excerpts', () => {
  const runtime = {
    piApi: 'openai-completions',
    contextWindowTokens: 4000,
    maxOutputTokens: 900,
  } as LlmRuntimeSnapshot;
  const history = historyToMessages(
    {
      history: [
        { role: 'user', content: '旧问题' },
        { role: 'assistant', content: '旧答'.repeat(4000) },
        { role: 'user', content: '最近的问题' },
        { role: 'assistant', content: '最近的回复' },
      ],
    },
    { id: 'test' } as never,
  );
  const r = fitTurnHistory({
    runtime,
    history,
    system: '原盘证据',
    user: '当前问题',
    summary: '更早'.repeat(5000),
    tools: [],
  });
  expect(r.history.map((x) => x.role)).toEqual(['user', 'assistant']);
  expect(r.history[0].content).toBe('最近的问题');
  expect(r.system).toBe('原盘证据');
});

it('keeps the active form and its evidence before an unrelated recent pair', () => {
  const runtime = {
    piApi: 'openai-completions',
    contextWindowTokens: 1740,
    maxOutputTokens: 850,
  } as LlmRuntimeSnapshot;
  const history = historyToMessages(
    {
      history: ['表单', '其他'].flatMap((label) => [
        { role: 'user' as const, content: label },
        { role: 'assistant' as const, content: '答'.repeat(170) },
      ]),
    },
    { id: 'test' } as never,
  );
  const fit = fitTurnHistory({
    runtime,
    history,
    priorities: [2, 0, 0, 0],
    system: '资料',
    user: '当前问题',
    tools: [],
  });
  expect(fit.history.map((x) => x.role)).toEqual(['user', 'assistant']);
  expect(fit.history[0].content).toBe('表单');
});
