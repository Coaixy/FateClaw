'use client';
import { CostReview } from '@/components/billing/cost-review';
import { useCallback, useEffect, useState, useRef } from 'react';
import { adminRequest } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
type Rate = {
  id: string;
  model: string;
  revision: number;
  node_revision: number;
  name: string;
  input: number | null;
  output: number | null;
};
type Report = { rates: Rate[] };
function RateRow({ rate, changed }: { rate: Rate; changed: () => void }) {
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const [saved, setSaved] = useState(rate.input !== null);
  return (
    <form
      className="owner-rate"
      onSubmit={async (e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true);
        try {
          await adminRequest(
            '/api/admin/provider-costs/' + encodeURIComponent(rate.id),
            {
              method: 'PUT',
              body: JSON.stringify({
                revision: rate.revision,
                input: Number(data.get('input')),
                output: Number(data.get('output')),
              }),
            },
          );
          setSaved(true);
          changed();
          toast('success', '成本单价已更新');
        } catch (e) {
          toast('error', e instanceof Error ? e.message : '更新失败');
        } finally {
          setBusy(false);
        }
      }}
    >
      <div>
        <b>{rate.name}</b>
        <small>
          {rate.model} · 节点版本 {rate.node_revision} ·{' '}
          {saved ? '已定价' : '待定价'}
        </small>
      </div>
      {(['input', 'output'] as const).map((key) => (
        <label className="agent-field" key={key}>
          {key === 'input' ? '输入成本' : '输出成本'}
          <input
            name={key}
            type="number"
            min="0"
            max="100000000"
            step="0.000001"
            placeholder="未设置"
            required
            disabled={busy}
            onChange={() => setSaved(false)}
            defaultValue={rate[key] ?? ''}
          />
        </label>
      ))}
      <button className="desk-button" disabled={busy || saved}>
        保存单价
      </button>
    </form>
  );
}
export default function Review() {
  const [data, setData] = useState<Report>();
  const [error, setError] = useState('');
  const seq = useRef(0);
  const load = useCallback(() => {
    const id = ++seq.current;
    setError('');
    adminRequest<Report>('/api/admin/provider-costs')
      .then((data) => {
        if (id === seq.current) setData(data);
      })
      .catch((e) => {
        if (id === seq.current) setError(e.message);
      });
  }, []);
  useEffect(load, [load]);
  if (error)
    return (
      <AdminAlert tone="error">
        {error}{' '}
        <button className="desk-button" onClick={load}>
          重试
        </button>
      </AdminAlert>
    );
  if (!data) return <AdminLoadingState />;

  return (
    <div className="desk-stack">
      <CostReview onChange={load} />
      <section className="desk-panel owner-card">
        <h2>节点单价（积分 / 百万 Token）</h2>
        {data.rates.map((rate) => (
          <RateRow
            key={[rate.id, rate.revision, rate.input, rate.output].join('/')}
            rate={rate}
            changed={load}
          />
        ))}
      </section>
    </div>
  );
}
