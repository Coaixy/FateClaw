import { describe, it, expect } from 'vitest';
import { summarizeUsage } from '@/components/memory/memory-policy';
describe('memory summary', () => {
  it('shows zero without a fabricated percentage', () => {
    expect(summarizeUsage([])).toEqual({
      calls: 0,
      input: 0,
      output: 0,
      tokens: 0,
      inputShare: 0,
    });
  });
  it('sums usage across tasks before computing proportions', () => {
    const use = summarizeUsage([
      {
        purpose: 'memory.extract',
        input_tokens: 12,
        output_tokens: 2,
        calls: 1,
      },
      { purpose: 'other', calls: 2, input_tokens: 3, output_tokens: 3 },
    ]);
    expect(use).toEqual({
      calls: 3,
      input: 15,
      output: 5,
      tokens: 20,
      inputShare: 75,
    });
  });
});
