'use client';
import { useState } from 'react';
import type { DeepSeekCostBoard } from '@fateclaw/contracts/model-settings';
import {
  Activity,
  CalendarDays,
  ChartPie,
  ListOrdered,
  ReceiptText,
  Wallet,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Figures, Segments } from '@/components/ui/workspace';
import { CostTrend } from './cost-trend';
import { cny, calls, percent, service, shortDate } from './cost-values';
export { cny } from './cost-values';

const palette = [
  'var(--jade-rich)',
  'var(--clay)',
  'var(--azure)',
  'var(--gold)',
  'var(--jade-light)',
  '#a78db3',
  '#66879b',
  '#ab825b',
];

function Distribution({ data }: { data: DeepSeekCostBoard }) {
  const [group, setGroup] = useState<'models' | 'purposes'>('models');
  const [chosen, choose] = useState<number | null>(null);
  const [hover, highlight] = useState<number | null>(null);
  const rows = data[group];
  const active = hover ?? chosen;
  const selected = active === null ? undefined : rows[active];
  const total = data.amount;
  const center = selected?.amount ?? total;
  return (
    <section className="desk-panel token-panel">
      <header>
        <h2>
          <ChartPie />
          成本分布
        </h2>
        <Segments
          label="成本分布"
          value={group}
          onChange={(value) => {
            setGroup(value);
            choose(null);
            highlight(null);
          }}
          options={
            [
              { id: 'models', name: '模型' },
              { id: 'purposes', name: '用途' },
            ] as const
          }
        />
      </header>
      <div className="usage-ring" onMouseLeave={() => highlight(null)}>
        <svg viewBox="0 0 216 216" aria-hidden>
          {Array.from({ length: 60 }, (_, i) => (
            <path
              key={i}
              d={i % 5 ? 'M108 4v3' : 'M108 2v7'}
              transform={`rotate(${i * 6} 108 108)`}
              stroke={
                i % 5 ? 'var(--color-hairline)' : 'var(--color-muted-soft)'
              }
              strokeWidth={1.2}
            />
          ))}
          <circle
            cx="108"
            cy="108"
            r="82"
            strokeWidth="19"
            stroke="var(--color-surface-soft)"
            fill="none"
          />
          <circle
            cx="108"
            cy="108"
            r="65"
            stroke="var(--color-hairline-soft)"
            fill="none"
          />
          {rows.map((row, i) => {
            if (!total || !row.amount) return null;
            const start =
              rows.slice(0, i).reduce((s, r) => s + r.amount, 0) / total;
            const fraction = row.amount / total;
            const gap = fraction === 1 ? 0 : Math.min(fraction / 4, 0.007);
            const size = Math.min(1, fraction - gap);
            return (
              <circle
                key={row.label}
                cx={108}
                cy={108}
                r={82}
                pathLength="1"
                fill="none"
                transform={`rotate(${start * 360 + gap * 180 - 90} 108 108)`}
                strokeDasharray={size + ' ' + (1 - size)}
                stroke={palette[i % palette.length]}
                strokeWidth={i === active ? 24 : 19}
                opacity={active === null || active === i ? 1 : 0.4}
                onMouseEnter={() => highlight(i)}
                onMouseLeave={() => highlight(null)}
                onClick={() => choose(chosen === i ? null : i)}
              />
            );
          })}
        </svg>
        <div aria-live="polite">
          <span>{selected ? service(selected.label) : '预估成本'}</span>
          <strong>{cny(center)}</strong>
          <small>{calls(selected?.calls ?? data.calls)} 次</small>
        </div>
      </div>
      <div className="cost-keys">
        {rows.map((row, i) => (
          <button
            key={row.label}
            type="button"
            aria-pressed={chosen === i}
            data-active={active === i}
            onMouseEnter={() => highlight(i)}
            onMouseLeave={() => highlight(null)}
            onClick={() => {
              choose(i === chosen ? null : i);
              highlight(null);
            }}
          >
            <i style={{ backgroundColor: palette[i % palette.length] }} />
            <span>{service(row.label)}</span>
            <b>{cny(row.amount)}</b>
            <span>{percent(row.amount, total)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Totals({ data }: { data: DeepSeekCostBoard }) {
  const [page, setPage] = useState(0);
  const rows = data.series.filter((r) => r.calls > 0).reverse();
  const pages = Math.ceil(rows.length / 7);
  return (
    <section className="desk-panel consumption">
      <header>
        <h2>
          <ListOrdered />
          {data.days === 1 ? '分时汇总' : '每日汇总'}
        </h2>
        {pages > 1 && (
          <div className="desk-actions">
            <button
              aria-label="上一页"
              className="desk-button square"
              disabled={!page}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <span>
              {page + 1} / {pages}
            </span>
            <button
              aria-label="下一页"
              className="desk-button square"
              disabled={page + 1 >= pages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </header>
      {!rows.length ? (
        <div className="cost-empty">—</div>
      ) : (
        <div className="cost-table" role="table">
          <div role="row">
            {[
              data.days === 1 ? '时段' : '日期',
              '成本占比',
              '调用量',
              '单次成本',
              '预估成本',
            ].map((v) => (
              <span key={v} role="columnheader">
                {v}
              </span>
            ))}
          </div>
          {rows.slice(page * 7, page * 7 + 7).map((row) => (
            <div key={row.label} role="row">
              <span role="cell">{shortDate(row.label)}</span>
              <span role="cell" className="cost-bar">
                <i>
                  <i style={{ width: percent(row.amount, data.amount) }} />
                </i>
                {percent(row.amount, data.amount)}
              </span>
              <span role="cell">{calls(row.calls)}</span>
              <span role="cell">{cny(row.amount / row.calls, true)}</span>
              <b role="cell">{cny(row.amount)}</b>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
export function DeepSeekEstimate({ data }: { data: DeepSeekCostBoard }) {
  return (
    <>
      <Figures
        items={[
          { icon: Wallet, label: '预估总成本', value: cny(data.amount) },
          {
            icon: CalendarDays,
            label: data.days === 1 ? '小时峰值' : '日均成本',
            value:
              data.days === 1
                ? cny(
                    data.amount === null
                      ? null
                      : Math.max(...data.series.map((r) => r.amount)),
                    true,
                  )
                : cny(data.daily, true),
          },
          {
            icon: ReceiptText,
            label: '单次成本',
            value: cny(data.average, true),
          },
          {
            icon: Activity,
            label: '调用量',
            value: calls(data.calls),
            unit: '次',
          },
        ]}
      />
      <div className="desk-charts">
        <CostTrend data={data} />
        <Distribution data={data} />
      </div>
      <Totals data={data} />
    </>
  );
}
