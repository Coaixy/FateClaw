import { it, expect } from 'vitest';
import { failureMessages, modelReason } from '#runtime/turns/failures';

it.each([
  ['quota', 'model_config'],
  ['network', 'model_network'],
  ['overloaded', 'model_busy'],
  ['invalid_request', 'model_parameters'],
  ['context', 'context_limit'],
  ['shared_pool_rate_limit', 'model_busy'],
  ['timeout', 'timeout'],
  ['unavailable', 'unavailable'],
] as const)(
  'maps provider %s to a safe recovery without directing users to recharge',
  (kind, reason) => {
    expect(modelReason(kind)).toBe(reason);
    expect(failureMessages[reason]).not.toMatch(/充值|余额|单轮上限/);
    expect(failureMessages[reason]).toContain('不扣积分');
  },
);
it('keeps spend limit separate from funds', () => {
  expect(failureMessages.insufficient_balance).toContain('余额');
  expect(failureMessages.charge_limit).toContain('上限');
  expect(failureMessages.charge_limit).not.toContain('余额');
});
