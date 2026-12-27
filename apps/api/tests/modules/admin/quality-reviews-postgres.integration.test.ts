import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { listQuality, updateQuality } from '#modules/admin/quality-reviews';
import { listPaipanRegistry } from '#modules/chat/paipan-registry';
import { normalizeChartParameters } from '#modules/chat/paipan-runtime';
import { chartReceipt } from '#modules/chat/chart-receipt';

isolatedDatabase('quality review workflow and fixed engine receipts', (db) => {
  it('seeds seven executable samples and excludes unreviewed samples from rates', async () => {
    const all = await listQuality({ status: 'all' });
    expect(all.items).toHaveLength(7);
    expect(all.stats).toMatchObject({
      total: 7,
      engine_valid: 7,
      reviewed: 0,
      fact_error_rate: null,
      repeat_question_rate: null,
    });
    for (const item of all.items) {
      const skill = listPaipanRegistry().find((x) => x.dir === item.skill)!;
      const input = normalizeChartParameters({
        skill,
        input: item.fixture.input,
      });
      const output = await skill.runner(structuredClone(input));
      const receipt = chartReceipt(item.skill, input, output);
      expect(receipt.receipt.digest).toBe(item.fixture.receipt);
      expect(receipt.output).toContain('系统排盘结果');
    }
    await updateQuality(
      {
        id: 'quality-iching',
        status: 'approved',
        notes: '人工复核',
        fact_error: false,
        repeat_question: false,
      },
      'owner',
    );
    await updateQuality(
      {
        id: 'quality-qimen',
        status: 'needs_fix',
        notes: '事实待修',
        fact_error: true,
        repeat_question: null,
      },
      'owner',
    );
    const report = await listQuality({ status: 'all' });
    expect(report.stats).toMatchObject({
      reviewed: 2,
      fact_error_rate: 0.5,
      repeat_question_rate: 0,
    });
    expect((await listQuality({ status: 'pending' })).items).toHaveLength(5);
  });
});
