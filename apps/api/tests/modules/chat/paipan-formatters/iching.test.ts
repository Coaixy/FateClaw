import { describe, expect, it } from 'vitest';

import { formatIchingPaipan } from '#modules/chat/paipan-formatters/iching';
import { runIchingPaipan } from '#modules/chat/paipan-runners/iching';

async function format(input: Record<string, unknown>): Promise<string> {
  const pan = await runIchingPaipan({
    method: 'manual',
    datetime: '2026-04-17 14:30',
    ...input,
  });
  return formatIchingPaipan(JSON.parse(JSON.stringify(pan)));
}

describe('formatIchingPaipan 回头生克标记', () => {
  it('动爻变出克本爻之爻时标注回头克', async () => {
    const output = await format({ yao: '789678' });
    expect(output).toContain('〔回头克〕');
  });

  it('动爻变出生本爻之爻时标注回头生', async () => {
    const output = await format({
      yao: '666666',
      datetime: '2024-08-08 09:15',
    });
    expect(output).toContain('〔回头生〕');
  });

  it('静卦不产生任何回头生克标记', async () => {
    const output = await format({ yao: '777777' });
    expect(output).not.toContain('回头');
  });

  it('比和且地支顺行时标注化进神', async () => {
    const output = await format({ yao: '768777' });
    expect(output).toContain('〔化进神〕');
  });

  it('比和且地支逆行时标注化退神', async () => {
    const output = await format({ yao: '798777' });
    expect(output).toContain('〔化退神〕');
  });
});
