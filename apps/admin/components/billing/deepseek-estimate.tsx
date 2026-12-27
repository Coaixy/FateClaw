'use client';

import type { DeepSeekCostEstimate } from '@fateclaw/contracts/model-settings';
import {
  Coins,
  Calculator,
  MessagesSquare,
  ChartNoAxesCombined,
} from 'lucide-react';
import { Figures } from '@/components/ui/workspace';

export const cny = (amount: number | null) =>
  amount === null
    ? '—'
    : '¥' +
      amount.toLocaleString('zh-CN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: amount > 0 && amount < 0.01 ? 8 : 4,
      });
const number = (amount: number | null) =>
  amount === null ? '—' : amount.toLocaleString('zh-CN');
const services: Record<string, string> = {
  chat: '对话',
  preview: '技能试读',
  memory: '记忆整理',
  health: '健康检查',
};

export function DeepSeekEstimate({
  estimate: e,
  revenue,
  turns,
}: {
  estimate: DeepSeekCostEstimate;
  revenue: number;
  turns: number;
}) {
  const rows = e.rows.filter((r) => r.covered > 0);
  const gap = e.calls - e.covered;
  return (
    <>
      <Figures
        items={[
          {
            icon: Calculator,
            label: 'API 成本估算',
            value: cny(e.total),
            sub: e.covered
              ? '已覆盖 ' + e.covered + ' / ' + e.calls + ' 次调用'
              : '暂无可估算的调用',
          },
          {
            icon: MessagesSquare,
            label: '已记录用量',
            value: cny(e.recorded),
            sub: e.known + ' 次 · 按公开价估算',
          },
          {
            icon: ChartNoAxesCombined,
            label: '推算用量',
            value: cny(e.fallback),
            sub: e.approximated + ' 次 · 其中 ' + e.inputOnly + ' 次仅计输入',
          },
          {
            icon: Coins,
            label: '用户实扣积分',
            value: number(revenue),
            sub: turns + ' 次按量结算',
          },
        ]}
      />
      <section className="desk-panel owner-card">
        <header>
          <h2>DeepSeek 公开价估算</h2>
          <a
            className="desk-button"
            href={e.source}
            target="_blank"
            rel="noreferrer"
          >
            查看官方价格
          </a>
        </header>
        <p className="desk-muted">
          按北京时间和每百万 Token 的人民币单价估算。价格核对日期为 {e.asOf}
          ，不含独立工具费、渠道加价或折扣。估算仅供参考，不影响用户扣费。
        </p>
        {rows.map((r) => (
          <div
            className="lf-ops-row"
            key={[r.tier, r.purpose, r.multiplier].join('/')}
          >
            <div>
              <b>
                {r.tier} · {services[r.purpose] ?? r.purpose} ·{' '}
                {r.multiplier === 2 ? '高峰' : '空闲'} · {r.covered} 次
              </b>
              <small>
                输入 {number(r.inputs)} · 含缓存命中 {number(r.hits)} · 输出{' '}
                {number(r.outputs)}
              </small>
              <small>
                命中 {cny(r.hit_price)} · 未命中 {cny(r.miss_price)} · 输出{' '}
                {cny(r.output_price)}
              </small>
            </div>
            <strong title={r.amount?.toFixed(8)}>{cny(r.amount)}</strong>
          </div>
        ))}
        {gap > 0 && (
          <p className="desk-muted">
            {gap} 次缺少足够的用量信息、适用价目或模型信息，未纳入合计。
          </p>
        )}
        <details>
          <summary>估算方法与适用范围</summary>
          <div className="agent-field desk-muted">
            <p>
              周一至周五的 09:00–12:00 和 14:00–18:00
              为高峰，周末和已收录的中国节假日按空闲价。计价时间以请求开始为准。
            </p>
            <p>
              输入总量扣除缓存命中部分后按未命中计价。{e.cacheMissing}{' '}
              次无缓存明细，按全部未命中估算，费用可能偏高。
            </p>
            <p>
              缺少回执时优先采用发送时的输入估算和该次实际收到的回复片段。
              {e.historical}{' '}
              次历史调用依据问题长度及可用的同节点同版本输入中位数推算。无法确认的输出没有计入，失败或取消的请求可能没有实际费用。
            </p>
            <p>
              {e.indirect} 次使用自定义地址或无法确认直连，按对应模型官价参考。
              {e.inferred} 次缺少版本记录，使用迁移时的节点名称推断。
            </p>
          </div>
        </details>
      </section>
    </>
  );
}
