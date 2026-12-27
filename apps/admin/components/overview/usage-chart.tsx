'use client';

import { useId, useState } from 'react';
import {
  CalendarDays,
  ChartColumn,
  ChartSpline,
  ChevronDown,
  UsersRound,
  MessagesSquare,
  Layers3,
  TrendingUp,
  ChartNoAxesCombined,
  Clock3,
  Mountain,
} from 'lucide-react';
import type { GlobalStats } from '@/lib/admin-api';
import { Segments } from '@/components/ui/workspace';
import {
  areaLine,
  compact,
  scale,
  series,
  type Range,
  type Metric,
  type Point,
} from './chart-data';

type ChartStyle = 'area' | 'columns';
const fmt = (n: number) => n.toLocaleString('zh-CN');

function Plot({
  points,
  kind,
  metric,
  unit,
  recent,
}: {
  points: Point[];
  kind: ChartStyle;
  metric: Metric;
  unit: string;
  recent: boolean;
}) {
  const gradient = useId();
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const values = points.map((p) => p[metric]);
  const high = Math.max(0, ...values);
  const peak = values.indexOf(high);
  const ticks = scale(high);
  const line = areaLine(values, ticks[0]);
  const count = points.length;
  const selected = hovered ?? pinned;
  const active = selected != null && selected < count ? selected : null;
  const index = active ?? peak;
  const current = points[index];
  const x = count ? ((index + 0.5) * 100) / count : 0;
  const y = 100 - ((values[index] ?? 0) * 100) / ticks[0];
  const total = values.reduce((sum, n) => sum + n, 0);
  const tickCount = recent ? 5 : count <= 7 ? 7 : 6;
  const tickIndices = Array.from({ length: tickCount }, (_, i) =>
    Math.round((i * (count - 1)) / (tickCount - 1)),
  );
  const measure =
    metric === 'active_users' && count
      ? Math.round((total / count) * 10) / 10
      : total;
  return (
    <>
      <div
        className="chart-area"
        role="group"
        aria-label={unit + '趋势'}
        onMouseLeave={() => setHovered(null)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setHovered(null);
            setPinned(null);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setPinned(null);
            setHovered(null);
            return;
          }
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key))
            return;
          e.preventDefault();
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? count - 1
                : Math.max(
                    0,
                    Math.min(
                      count - 1,
                      index + (e.key === 'ArrowLeft' ? -1 : 1),
                    ),
                  );
          e.currentTarget.querySelectorAll('button')[next]?.focus();
        }}
      >
        {ticks.map((v, i) => (
          <div key={v} style={{ top: i * 25 + '%' }} className="chart-rule">
            <span>{compact(v)}</span>
          </div>
        ))}
        {kind === 'area' && count > 0 && (
          <svg
            className="chart-area-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden
          >
            <defs>
              <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity=".31" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".025" />
              </linearGradient>
            </defs>
            <path d={line + ' V100 H0 Z'} fill={'url(#' + gradient + ')'} />
            <path
              d={line}
              vectorEffect="non-scaling-stroke"
              stroke="currentColor"
              fill="none"
              strokeWidth="2.4"
              strokeLinejoin="round"
            />
          </svg>
        )}
        {current && (
          <div
            aria-hidden
            className="chart-cursor"
            style={{ left: x + '%', top: y + '%' }}
          />
        )}
        {high === 0 && active === null && (
          <span className="plot-empty">此时段暂无数据</span>
        )}
        <div className="chart-hits">
          {points.map((p, i) => (
            <button
              key={p.key}
              type="button"
              aria-label={p.interval + '，' + unit + ' ' + fmt(p[metric])}
              aria-pressed={pinned === i}
              data-highlighted={i === index && (high > 0 || active !== null)}
              tabIndex={i === (index < 0 ? 0 : index) ? 0 : -1}
              onMouseEnter={() => setHovered(i)}
              onFocus={() => setHovered(i)}
              onClick={() => {
                setPinned(pinned === i ? null : i);
                setHovered(null);
              }}
            >
              {kind === 'columns' ? (
                <i
                  className="chart-column"
                  style={{ height: (values[i] * 100) / ticks[0] + '%' }}
                />
              ) : (
                <i
                  className="chart-dot"
                  style={{ bottom: (values[i] * 100) / ticks[0] + '%' }}
                />
              )}
              {tickIndices.includes(i) && (
                <span className="chart-label">{p.label}</span>
              )}
            </button>
          ))}
        </div>
        {current && (high > 0 || active !== null) && (
          <div
            aria-hidden
            className={active === null ? 'peak-label' : 'chart-tooltip'}
            style={{
              left: x + '%',
              top: y + '%',
              transform:
                'translate(' +
                -x +
                '%, ' +
                (active === null || y > 50 ? 'calc(-100% - 13px)' : '13px') +
                ')',
            }}
          >
            {active === null ? (
              fmt(high)
            ) : (
              <>
                <span>
                  <Clock3 size={12} />
                  {current.interval}
                </span>
                <strong>
                  {fmt(current[metric])} <small>{unit}</small>
                </strong>
              </>
            )}
          </div>
        )}
      </div>
      <footer className="chart-stats">
        <span>
          <TrendingUp size={15} />
          {metric === 'active_users' ? '平均' : '合计'}
          <b>{count ? fmt(measure) : '—'}</b>
        </span>
        <span>
          <Mountain size={15} />
          峰值<b>{count ? fmt(high) : '—'}</b>
        </span>
        <span>{recent ? '每 5 分钟' : '按日统计'}</span>
      </footer>
    </>
  );
}

export function UsageChart({ stats }: { stats: GlobalStats }) {
  const [range, setRange] = useState<Range>(() =>
    stats.recent_activity?.some((p) => p.requests > 0) ? 'recent' : '7',
  );
  const [metric, setMetric] = useState<Metric>('tokens');
  const [kind, setKind] = useState<ChartStyle>('area');
  const points = series(stats, range);
  const options = [
    { id: 'tokens', name: 'Token 用量', icon: Layers3 },
    {
      id: 'messages',
      name: range === 'recent' ? '请求数' : '消息数',
      icon: MessagesSquare,
    },
    { id: 'active_users', name: '活跃用户', icon: UsersRound },
  ] as const;
  const unit =
    metric === 'tokens'
      ? 'Token'
      : metric === 'active_users'
        ? '人'
        : range === 'recent'
          ? '次'
          : '条';
  return (
    <section className="desk-panel usage-panel" data-series={metric}>
      <header>
        <h2>
          <ChartNoAxesCombined />
          使用趋势
        </h2>
        <label className="period-select">
          <CalendarDays />
          <select
            value={range}
            aria-label="趋势周期"
            onChange={(e) => setRange(e.target.value as Range)}
          >
            {!!stats.recent_activity?.length && (
              <option value="recent">近 2 小时</option>
            )}
            <option value="7">近 7 天</option>
            <option value="30">近 30 天</option>
          </select>
          <ChevronDown />
        </label>
      </header>
      <div className="chart-switches">
        <Segments
          label="趋势指标"
          options={options}
          value={metric}
          onChange={setMetric}
        />
        <div role="group" aria-label="图表样式">
          <button
            type="button"
            aria-label="面积图"
            title="面积图"
            aria-pressed={kind === 'area'}
            onClick={() => setKind('area')}
          >
            <ChartSpline size={17} />
          </button>
          <button
            type="button"
            aria-label="柱状图"
            title="柱状图"
            aria-pressed={kind === 'columns'}
            onClick={() => setKind('columns')}
          >
            <ChartColumn size={17} />
          </button>
        </div>
      </div>
      <Plot
        key={range + metric}
        points={points}
        kind={kind}
        metric={metric}
        unit={unit}
        recent={range === 'recent'}
      />
    </section>
  );
}
