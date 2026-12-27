import { it, expect } from 'vitest';
import {
  measureContext,
  contextBudget,
} from '../src/model-settings/context-size.js';
it('uses only projected text, tool arguments and schemas, without counting duplicated tool details or logs', () => {
  const message = {
    role: 'toolResult',
    toolName: 'read',
    content: [{ type: 'text', text: '甲'.repeat(100) }],
    details: { text: '甲'.repeat(25000) },
    nestedCalls: ['never shown'],
  };
  const size = measureContext({ messages: [message] });
  expect(size.bytes).toBe(304);
  const bigger = measureContext({
    tools: [{ name: 'read', parameters: { id: 'string' } }],
    messages: [
      message,
      {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'read', arguments: { id: 'a' } }],
      },
    ],
  });
  expect(bigger.bytes).toBeGreaterThan(size.bytes + 40);
  expect(bigger.tools).toBe(1);
  expect(
    contextBudget(bigger, 'anthropic-messages').estimatedInput,
  ).toBeGreaterThan(contextBudget(bigger, 'openai-completions').estimatedInput);
});
it('accounts for structured blocks and keeps all four protocol estimates under the safety bound', () => {
  const size = measureContext({
    messages: [
      {
        role: 'system',
        sections: { s: '已知' },
        toolsAdded: [{ name: 'test' }],
        content: '中文对话'.repeat(800),
      },
      { role: 'user', content: '12345 🪙' },
    ],
  });
  for (const api of [
    'openai-completions',
    'openai-responses',
    'google-generative-ai',
    'anthropic-messages',
  ] as const) {
    const { estimatedInput, reserveInput } = contextBudget(size, api);
    expect(estimatedInput).toBeGreaterThan(3200);
    expect(estimatedInput).toBeLessThan(5700);
    expect(reserveInput).toBeGreaterThanOrEqual(9600);
  }
});
