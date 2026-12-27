import { it, expect } from 'vitest';
import { isolatedDatabase } from '../../isolated-db.js';
import { listQuality, updateQuality } from '#modules/admin/quality-reviews';
isolatedDatabase('quality review workflow', (_db) => {
  it('seeds seven pending samples and excludes pending from reviewed counts', async () => {
    const all = await listQuality({ status: 'all' });
    expect(all.items).toHaveLength(7);
    expect(all.items.every((x) => x.status === 'pending')).toBe(true);
    await updateQuality(
      {
        id: 'quality-iching',
        status: 'approved',
        notes: '结构复核完成',
        fact_error: false,
        repeat_question: false,
      },
      'owner',
    );
    expect((await listQuality({ status: 'approved' })).items[0]).toMatchObject({
      id: 'quality-iching',
      reviewer: 'owner',
    });
    expect((await listQuality({ status: 'pending' })).items).toHaveLength(6);
    expect(all.disclaimer).toContain('未审核');
  });
});
