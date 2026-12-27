'use client';
import { useEffect, useState } from 'react';
import { adminRequest } from '@/lib/admin-api';
type Item = {
  id: string;
  skill: string;
  fixture: Record<string, unknown>;
  status: string;
  notes: string;
  fact_error: boolean | null;
  repeat_question: boolean | null;
};
export function QualityReview() {
  const [items, set] = useState<Item[]>([]);
  const [error, fail] = useState('');
  const load = () =>
    adminRequest<{ items: Item[]; disclaimer: string }>(
      '/api/admin/operations/quality',
    )
      .then((x) => set(x.items))
      .catch((e) => fail(e.message));
  useEffect(() => {
    void load();
  }, []);
  async function update(item: Item, status: string) {
    await adminRequest('/api/admin/operations/quality', {
      method: 'PATCH',
      body: JSON.stringify({
        id: item.id,
        status,
        notes: item.notes || '',
        fact_error: item.fact_error,
        repeat_question: item.repeat_question,
      }),
    });
    load();
  }
  return (
    <section className="desk-panel owner-card">
      <h2>七术固定样例人工审核</h2>
      <p className="desk-muted">
        只展示固定样例和人工结论。未审核样例不计入准确率，系统事实校验不能替代专业盲评。
      </p>
      {error && <p role="alert">{error}</p>}
      {items.map((item) => (
        <article className="lf-ops-row" key={item.id}>
          <div>
            <b>{item.skill}</b>
            <small>
              {String(item.fixture.label)} · 状态 {item.status}
            </small>
          </div>
          <div className="lf-ops-actions">
            <button
              className="desk-button"
              onClick={() => update(item, 'approved')}
            >
              审核通过
            </button>
            <button
              className="desk-button"
              onClick={() => update(item, 'needs_fix')}
            >
              标记需修复
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
