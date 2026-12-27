'use client';

import { useId, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChartPie } from 'lucide-react';
import type { GlobalStats } from '@/lib/admin-api';
import { Segments } from '@/components/ui/workspace';
import { compact } from './chart-data';

const keys = [
  { name: '输入', icon: ArrowDownLeft },
  { name: '输出', icon: ArrowUpRight },
];
export function TokenRing({ stats }: { stats: GlobalStats }) {
  const [period, setPeriod] = useState<'all' | 'today'>('all');
  const [hover, setHover] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const active = hover ?? selected;
  const mask = useId();
  const values =
    period === 'all'
      ? [stats.total_input_tokens, stats.total_output_tokens]
      : [stats.today_input_tokens, stats.today_output_tokens];
  const total = values[0] + values[1];
  const ratio = total ? values[0] / total : 0;
  const gap = Math.min(0.007, ratio / 3, (1 - ratio) / 3);
  const center = active === null ? total : values[active];
  const percent = (n: number) =>
    total ? ((100 * n) / total).toFixed(1) + '%' : '—';
  return (
    <section className="desk-panel token-panel">
      <header>
        <h2>
          <ChartPie />
          Token 构成
        </h2>
        <Segments
          label="构成周期"
          value={period}
          onChange={setPeriod}
          options={
            [
              { id: 'today', name: '今日' },
              { id: 'all', name: '累计' },
            ] as const
          }
        />
      </header>
      <div className="usage-ring" onMouseLeave={() => setHover(null)}>
        <svg aria-hidden viewBox="0 0 216 216">
          <defs>
            <linearGradient id={mask} x1="0" y1="0" x2=".85" y2="1">
              <stop offset="0%" stopColor="var(--jade-rich)" />
              <stop offset="100%" stopColor="var(--jade-light)" />
            </linearGradient>
          </defs>
          {Array.from({ length: 60 }, (_, i) => (
            <path
              key={i}
              d={i % 5 === 0 ? 'M108 2v7' : 'M108 5v3'}
              transform={`rotate(${i * 6} 108 108)`}
              stroke={
                i % 5 === 0
                  ? 'var(--color-muted-soft)'
                  : 'var(--color-hairline)'
              }
              strokeWidth="1.2"
            />
          ))}
          <circle
            cx={108}
            cy={108}
            r={82}
            strokeWidth={19}
            fill="none"
            stroke="var(--color-surface-soft)"
          />
          <circle
            cx={108}
            cy={108}
            r={65}
            fill="none"
            stroke="var(--color-hairline-soft)"
          />
          {values.map((v, i) => {
            if (!v || !total) return null;
            const length = v / total - gap;
            return (
              <circle
                key={i}
                cx={108}
                cy={108}
                r={82}
                pathLength="1"
                fill="none"
                transform={`rotate(${(i ? ratio : 0) * 360 + gap * 180 - 90} 108 108)`}
                stroke={i ? 'var(--clay)' : `url(#${mask})`}
                strokeDasharray={length + ' ' + (1 - length)}
                strokeWidth={active === i ? 24 : 19}
                opacity={active === null || active === i ? 1 : 0.35}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
                onClick={() => setSelected(selected === i ? null : i)}
              />
            );
          })}
        </svg>
        <div aria-live="polite">
          <span>
            {active !== null
              ? keys[active].name + '用量'
              : period === 'today'
                ? '今日用量'
                : '累计用量'}
          </span>
          <strong title={center.toLocaleString('zh-CN')}>
            {center >= 1000000
              ? compact(center)
              : center.toLocaleString('zh-CN')}
          </strong>
          <small>{active !== null ? percent(center) : 'Tokens'}</small>
        </div>
      </div>
      <div className="ring-keys">
        {keys.map(({ name, icon: Icon }, i) => (
          <button
            key={name}
            type="button"
            aria-pressed={selected === i}
            onMouseEnter={() => setHover(i)}
            onMouseLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            onClick={() => {
              setHover(null);
              setSelected(selected === i ? null : i);
            }}
          >
            <i>
              <Icon size={15} />
            </i>
            {name}
            <b>{values[i].toLocaleString('zh-CN')}</b>
            <span>{percent(values[i])}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
