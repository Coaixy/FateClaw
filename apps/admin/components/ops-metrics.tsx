'use client';
import { useEffect, useState } from 'react';
import {
  ChartNoAxesCombined,
  MessagesSquare,
  ReceiptText,
  Activity,
  Users,
} from 'lucide-react';
import { adminRequest } from '@/lib/admin-api';
import { Figures, PageHeading } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { cny } from './billing/cost-values';
type Metrics = {
  estimate: { total: number | null };
  turns: number;
  completed: number;
  first_turns: number;
  first_answers: number;
  followup_sessions: number;
  sessions: number;
  form_replies: number;
  board_reuse: number;
  fact_conflicts: number;
  avg_provider_cost: number | null;
  avg_turn_cny: number | null;
  first_p95: number | null;
  eligible_1: number;
  eligible_7: number;
  retained_1: number;
  retained_7: number;
};
const rate = (a: number, b: number) =>
  b ? ((a * 100) / b).toFixed(1) + '%' : '—';

export function OpsMetrics() {
  const [m, set] = useState<Metrics>(),
    [days, setDays] = useState(30),
    [nonce, refresh] = useState(0),
    [error, fail] = useState('');
  useEffect(() => {
    let current = true;
    fail('');
    set(undefined);
    void adminRequest<Metrics>('/api/admin/operations/metrics?days=' + days)
      .then((x) => {
        if (current) set(x);
      })
      .catch((e) => {
        if (current) fail(e.message);
      });
    return () => {
      current = false;
    };
  }, [days, nonce]);
  return (
    <div className="desk-stack">
      <PageHeading
        title="运营数据"
        icon={ChartNoAxesCombined}
        onRefresh={() => refresh((n) => n + 1)}
      >
        <select
          aria-label="统计时段"
          className="desk-button"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              近 {n} 天
            </option>
          ))}
        </select>
      </PageHeading>
      {error ? (
        <AdminAlert tone="error">{error}</AdminAlert>
      ) : !m ? (
        <AdminLoadingState />
      ) : (
        <>
          <Figures
            items={[
              {
                label: '请求完成率',
                icon: Activity,
                value: rate(m.completed, m.turns),
              },
              {
                label: '首轮完成率',
                icon: MessagesSquare,
                value: rate(m.first_answers, m.first_turns),
              },
              {
                label: '次日留存',
                icon: Users,
                value: rate(m.retained_1, m.eligible_1),
              },
              {
                label: '每轮预估成本',
                icon: ReceiptText,
                value: cny(m.avg_turn_cny, true),
              },
            ]}
          />
          <section className="desk-panel owner-card">
            <h2>追问与复用</h2>
            <div className="lf-runtime-strip">
              <span>
                会话追问率<b>{rate(m.followup_sessions, m.sessions)}</b>
              </span>
              <span>
                补问作答<b>{m.form_replies} 轮</b>
              </span>
              <span>
                原盘复用<b>{m.board_reuse} 轮</b>
              </span>
              <span>
                首段正文 P95
                <b>
                  {m.first_p95 === null
                    ? '—'
                    : (m.first_p95 / 1000).toFixed(2) + ' 秒'}
                </b>
              </span>
              <span>
                事实冲突拦截<b>{m.fact_conflicts} 轮</b>
              </span>
              <span>
                第七日留存<b>{rate(m.retained_7, m.eligible_7)}</b>
              </span>
            </div>
          </section>
          <section className="desk-panel owner-card">
            <h2>DeepSeek 预估成本</h2>
            <div className="lf-runtime-strip">
              <span>
                总额<b>{cny(m.estimate.total)}</b>
              </span>
              <span>
                每次调用<b>{cny(m.avg_provider_cost, true)}</b>
              </span>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
