'use client';
import { useEffect, useState } from 'react';
import { ChartNoAxesCombined, LoaderCircle } from 'lucide-react';
import type { DeepSeekCostBoard } from '@fateclaw/contracts/model-settings';
import { PageHeading, Segments } from '@/components/ui/workspace';
import { DeepSeekEstimate } from '@/components/billing/deepseek-estimate';
import { adminRequest } from '@/lib/admin-api';
import './costs.css';

const periods = [
  { id: '1', name: '今日' },
  { id: '7', name: '近 7 天' },
  { id: '30', name: '近 30 天' },
  { id: '90', name: '近 90 天' },
] as const;
export default function Costs() {
  const [period, setPeriod] = useState<(typeof periods)[number]['id']>('30');
  const [nonce, refresh] = useState(0);
  const [data, set] = useState<DeepSeekCostBoard>();
  const [failed, fail] = useState(false);
  const [loading, busy] = useState(true);
  useEffect(() => {
    const abort = new AbortController();
    busy(true);
    fail(false);
    void adminRequest<DeepSeekCostBoard>(
      '/api/admin/provider-costs/estimate?days=' + period,
      { signal: abort.signal },
    )
      .then((result) => {
        if (!abort.signal.aborted) set(result);
      })
      .catch(() => {
        if (!abort.signal.aborted) fail(true);
      })
      .finally(() => {
        if (!abort.signal.aborted) busy(false);
      });
    return () => abort.abort();
  }, [period, nonce]);
  return (
    <div className="desk-stack overview cost-board">
      <PageHeading
        title="DeepSeek 成本"
        icon={ChartNoAxesCombined}
        busy={loading}
        onRefresh={() => refresh((n) => n + 1)}
      >
        <Segments
          label="统计时段"
          value={period}
          options={periods}
          onChange={setPeriod}
        />
      </PageHeading>
      {failed ? (
        <div className="desk-panel cost-empty" role="alert">
          暂不可用
        </div>
      ) : !data || data.days !== Number(period) ? (
        <div className="cost-empty" role="status">
          <LoaderCircle size={18} className="animate-spin" />
        </div>
      ) : (
        <DeepSeekEstimate key={period + nonce} data={data} />
      )}
    </div>
  );
}
