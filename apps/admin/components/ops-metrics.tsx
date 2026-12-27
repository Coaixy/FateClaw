'use client';
import { useEffect, useState } from 'react';
import {
  ChartNoAxesCombined,
  MessagesSquare,
  ReceiptText,
  Activity,
  Users,
} from 'lucide-react';
import type { DeepSeekCostEstimate } from '@fateclaw/contracts/model-settings';
import { adminRequest } from '@/lib/admin-api';
import { Figures, PageHeading } from '@/components/ui/workspace';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { cny } from './billing/deepseek-estimate';
type Metrics = {
  days: number;
  turns: number;
  completed: number;
  first_turns: number;
  first_answers: number;
  followups: number;
  followup_sessions: number;
  sessions: number;
  form_replies: number;
  board_reuse: number;
  board_reuse_success: number;
  fact_conflicts: number;
  avg_provider_cost: number | null;
  cost_gaps: number;
  disclaimer: string;
  estimate: DeepSeekCostEstimate;
  cost_turns: number;
  avg_turn_cny: number | null;
  estimated_turns: number;
  first_p95: number | null;
  eligible_1: number;
  eligible_7: number;
  retained_1: number;
  retained_7: number;
};
const rate = (a: number, b: number) =>
  b ? ((a * 100) / b).toFixed(1) + '%' : '—';
const share = (a: number, b: number) => a + ' / ' + b;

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
                sub: share(m.completed, m.turns) + ' 轮完成',
              },
              {
                label: '首轮完成率',
                icon: MessagesSquare,
                value: rate(m.first_answers, m.first_turns),
                sub: share(m.first_answers, m.first_turns) + ' 个新会话',
              },
              {
                label: '次日留存',
                icon: Users,
                value: rate(m.retained_1, m.eligible_1),
                sub: share(m.retained_1, m.eligible_1) + ' 人',
              },
              {
                label: '每轮对话估算',
                icon: ReceiptText,
                value: cny(m.avg_turn_cny),
                sub: '有估算的 ' + m.cost_turns + ' 轮 · 含重试',
              },
            ]}
          />
          <section className="desk-panel owner-card">
            <h2>追问与复用</h2>
            <div className="lf-runtime-strip">
              <span>
                会话追问率<b>{rate(m.followup_sessions, m.sessions)}</b>
                <small>{m.followups} 轮自由追问</small>
              </span>
              <span>
                补问作答<b>{m.form_replies} 轮</b>
                <small>单列问题卡作答</small>
              </span>
              <span>
                原盘复用<b>{m.board_reuse} 轮</b>
                <small>完成 {m.board_reuse_success} 轮</small>
              </span>
              <span>
                首段正文 P95
                <b>
                  {m.first_p95 === null
                    ? '—'
                    : (m.first_p95 / 1000).toFixed(2) + ' 秒'}
                </b>
                <small>仅含有记录的成功请求</small>
              </span>
              <span>
                事实冲突拦截<b>{m.fact_conflicts} 轮</b>
              </span>
              <span>
                第七日留存<b>{rate(m.retained_7, m.eligible_7)}</b>
                <small>{share(m.retained_7, m.eligible_7)} 人</small>
              </span>
            </div>
            <p className="desk-muted">
              首轮取每个会话的首次请求。追问率按时段内有后续自由提问的会话占比计算。留存按首次成功对话的北京时间自然日分组，仅计观察日已结束的用户。没有可用样本时显示横线。
            </p>
          </section>
          <section className="desk-panel owner-card">
            <header>
              <h2>DeepSeek 估算</h2>
              <a href="/billing/costs/" className="desk-button">
                成本分析
              </a>
            </header>
            <div className="lf-runtime-strip">
              <span>
                参考总额<b>{cny(m.estimate.total)}</b>
                <small>含对话、记忆、试读</small>
              </span>
              <span>
                每次调用<b>{cny(m.avg_provider_cost)}</b>
                <small>
                  覆盖 {share(m.estimate.covered, m.estimate.calls)} 次
                </small>
              </span>
              <span>
                推算用量<b>{m.estimate.approximated} 次</b>
                <small>{m.estimate.inputOnly} 次仅计输入</small>
              </span>
              <span>
                未覆盖<b>{m.cost_gaps} 次</b>
                <small>不计入估算</small>
              </span>
            </div>
            <p className="desk-muted">
              {m.disclaimer} 每轮对话成本仅汇总各次调用均可估算的请求，含{' '}
              {m.estimated_turns} 轮推算用量。
            </p>
          </section>
        </>
      )}
    </div>
  );
}
