'use client';
import type { DeepSeekCostEstimate } from '@fateclaw/contracts/model-settings';
import { DeepSeekEstimate } from '@/components/billing/deepseek-estimate';
import { CostReview } from '@/components/billing/cost-review';
import { useCallback, useEffect, useState, useRef } from 'react';
import {
  ChartNoAxesCombined,
  Coins,
  Brain,
  TrendingUp,
  MessagesSquare,
  Calculator,
} from 'lucide-react';
import { adminRequest } from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';
import { PageHeading, Figures } from '@/components/ui/workspace';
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
type Report = {
  deepseek: DeepSeekCostEstimate;
  summary: {
    turns: number;
    calls: number;
    known: number;
    priced: number;
    unknown: number;
    dispatching: number;
    chat: number;
    revenue: number;
    memory: number;
    preview: number;
    missing: number;
    incomplete: number;
    unpriced: number;
    chat_unknown: number;
    memory_unknown: number;
    preview_unknown: number;
  };
  rates: Rate[];
};
const format = (n: number) =>
  n.toLocaleString('zh-CN', { maximumFractionDigits: 6 });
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
export default function Costs() {
  const [manual, showManual] = useState(false);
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
  const s = data.summary,
    gap = s.incomplete + s.missing,
    chatGap = s.chat_unknown + s.missing,
    otherGap = s.memory_unknown + s.preview_unknown,
    cost = s.chat + s.memory + s.preview;
  return (
    <div className="desk-stack">
      <PageHeading title="成本分析" icon={ChartNoAxesCombined} onRefresh={load}>
        <span className="desk-muted">近 30 天 · 公开价估算</span>
      </PageHeading>
      <DeepSeekEstimate
        estimate={data.deepseek}
        revenue={s.revenue}
        turns={s.turns}
      />
      <details
        className="desk-panel owner-card"
        onToggle={(e) => showManual(e.currentTarget.open)}
      >
        <summary>可选 · 手动核算采购成本与积分毛利</summary>
        <p className="desk-muted">
          仅在需要按自定义积分单价核对采购记录时填写。无需补录即可查看上方人民币估算。
        </p>
        <Figures
          items={[
            {
              icon: Coins,
              label: '对话实扣',
              value: format(s.revenue),
              sub: s.turns + ' 次按量结算',
            },
            {
              icon: MessagesSquare,
              label: '对话成本',
              value: chatGap ? '—' : format(s.chat),
              sub: chatGap
                ? '缺少用量或单价'
                : !s.turns
                  ? '暂无结算'
                  : '平均每笔 ' + format(s.chat / s.turns),
            },
            {
              icon: Brain,
              label: '记忆与试读',
              value: otherGap ? '—' : format(s.memory + s.preview),
              sub:
                '记忆 ' +
                (s.memory_unknown ? '—' : format(s.memory)) +
                ' · 试读 ' +
                (s.preview_unknown ? '—' : format(s.preview)),
            },
            {
              icon: TrendingUp,
              label: '积分毛利',
              value: gap ? '—' : format(s.revenue - cost),
              sub: gap ? '部分调用缺少单价或用量' : '对话实扣减全部调用成本',
            },
          ]}
        />
        <section className="desk-panel owner-card">
          <h2>费用明细覆盖</h2>
          <div className="lf-runtime-strip">
            <span>
              调用记录<b>{s.calls} 次</b>
              <small>近 30 天全部用途</small>
            </span>
            <span>
              用量已确认
              <b>
                {s.calls ? Math.round((100 * s.known) / s.calls) + '%' : '—'}
              </b>
              <small>
                {s.known} / {s.calls} 次
              </small>
            </span>
            <span>
              可估算采购成本
              <b>
                {s.calls ? Math.round((100 * s.priced) / s.calls) + '%' : '—'}
              </b>
              <small>用量和单价齐全 {s.priced} 次</small>
            </span>
            <span>
              缺少采购价<b>{s.unpriced} 次</b>
              <small>可能与未知用量重叠</small>
            </span>
            <span>
              用量待核对<b>{s.unknown} 次</b>
              <small>另有 {s.dispatching} 次正在调用</small>
            </span>
          </div>
        </section>
        {manual && <CostReview onChange={load} />}
        {gap > 0 && (
          <AdminAlert tone="warning">
            有 {s.incomplete} 次调用缺少单价或用量，另有 {s.missing}{' '}
            笔结算没有调用明细。数据不全时不估算毛利。
          </AdminAlert>
        )}
        <section className="desk-panel owner-card">
          <h2>
            <Calculator size={18} />
            供应商单价
          </h2>
          <p className="desk-muted">
            每百万 Token
            的积分成本，缓存按输入单价估算。单价仅用于新调用。更换供应商地址、协议或模型后需重新定价。用户售价在对话模型中设置。
          </p>
          {data.rates.map((rate) => (
            <RateRow
              key={[rate.id, rate.revision, rate.input, rate.output].join('/')}
              rate={rate}
              changed={load}
            />
          ))}
          {!data.rates.length && (
            <p className="desk-muted">请先添加模型节点。</p>
          )}
        </section>
      </details>
    </div>
  );
}
