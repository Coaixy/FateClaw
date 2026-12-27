import type {
  MemoryJobDto,
  MemoryRuntimeStatusDto,
} from '@fateclaw/contracts/memory';

export function summarizeUsage(rows: MemoryRuntimeStatusDto['usage_today']) {
  const totals = rows.reduce(
    (sum, row) => ({
      calls: sum.calls + row.calls,
      input: sum.input + row.input_tokens,
      output: sum.output + row.output_tokens,
    }),
    { calls: 0, input: 0, output: 0 },
  );
  const tokens = totals.input + totals.output;
  return {
    ...totals,
    tokens,
    inputShare: tokens ? (100 * totals.input) / tokens : 0,
  };
}
export function failureMessage(job: MemoryJobDto) {
  switch (job.error_code) {
    case 'MEMORY_MODEL_UNAVAILABLE':
      return '没有可用的对话节点，请检查模型设置。';
    case 'MEMORY.BUDGET_EXHAUSTED':
      return '今日整理额度已用完，明天可以重试。';
    case 'MEMORY_MODEL_TIMEOUT':
      return '模型响应超时。';
    case 'MEMORY_MODEL_INVALID_OUTPUT':
    case 'MEMORY_MODEL_INVALID_JSON':
      return '无法读懂模型返回的结果。';
    case 'MEMORY.SOURCE_TOO_LARGE':
      return '这段对话过长，无法整理。';
    default:
      return '上次整理未完成，可以重新尝试。';
  }
}
