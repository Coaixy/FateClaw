'use client';
import { useState, useId } from 'react';
import { ChartNoAxesCombined, Clock3 } from 'lucide-react';
import type {
  CostResult,
  DeepSeekCostBoard,
} from '@fateclaw/contracts/model-settings';
import { Segments } from '@/components/ui/workspace';
import { areaLine, compact, scale } from '@/components/overview/chart-data';
import { calls, cny, shortDate } from './cost-values';

type Metric = 'calls' | 'amount';
function CostPlot({
  series,
  metric,
}: {
  series: CostResult[];
  metric: Metric;
}) {
  const fill = useId();
  const [active, point] = useState<number | null>(null);
  const numbers = series.map((x) => x[metric]);
  const peak = Math.max(...numbers);
  const cost = metric === 'amount';
  const factor =
    cost && peak > 0
      ? 10 ** Math.min(10, Math.max(0, 2 - Math.floor(Math.log10(peak))))
      : 1;
  const ticks = scale(peak * factor).map((n) => n / factor);
  const max = ticks[0];
  const line = areaLine(numbers, max);
  const size = series.length;
  const index = active ?? numbers.indexOf(peak);
  const current = series[index];
  const x = (100 * (index + 0.5)) / size;
  const y = 100 - (current[metric] * 100) / max;
  const label = (row: CostResult) =>
    shortDate(row.label) +
    ' · ' +
    cny(row.amount, true) +
    ' · ' +
    calls(row.calls) +
    ' 次';
  const labels = new Set(
    Array.from({ length: Math.min(5, size) }, (_, i) =>
      Math.round((i * (size - 1)) / Math.max(1, Math.min(4, size - 1))),
    ),
  );
  return (
    <>
      <div
        className="chart-area"
        role="group"
        aria-label={cost ? '成本趋势' : '调用趋势'}
        onMouseLeave={() => point(null)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) point(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            point(null);
            return;
          }
          if (!['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key))
            return;
          e.preventDefault();
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? size - 1
                : Math.max(
                    0,
                    Math.min(
                      size - 1,
                      index + (e.key === 'ArrowLeft' ? -1 : 1),
                    ),
                  );
          e.currentTarget.querySelectorAll('button')[next]?.focus();
        }}
      >
        {ticks.map((v, i) => (
          <div className="chart-rule" key={i} style={{ top: i * 25 + '%' }}>
            <span>
              {v > 0 && v < 0.001
                ? Number(v.toPrecision(2)).toExponential()
                : compact(Number(v.toPrecision(5)))}
            </span>
          </div>
        ))}
        {cost && (
          <svg
            aria-hidden
            className="chart-area-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <defs>
              <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="currentColor" stopOpacity=".32" />
                <stop offset="1" stopColor="currentColor" stopOpacity=".035" />
              </linearGradient>
            </defs>
            <path d={line + ' V100 H0 Z'} fill={'url(#' + fill + ')'} />
            <path
              d={line}
              stroke="currentColor"
              strokeWidth="2.4"
              vectorEffect="non-scaling-stroke"
              fill="none"
            />
          </svg>
        )}
        <div
          className="chart-cursor"
          aria-hidden
          style={{ left: x + '%', top: y + '%' }}
        />
        <div className="chart-hits">
          {series.map((row, i) => (
            <button
              key={row.label}
              type="button"
              aria-label={label(row)}
              tabIndex={i === index ? 0 : -1}
              data-highlighted={i === index}
              onFocus={() => point(i)}
              onClick={() => point(i)}
              onMouseEnter={() => point(i)}
            >
              {cost ? (
                (i === index || size <= 7) && (
                  <i
                    className="chart-dot"
                    style={{ bottom: (numbers[i] * 100) / max + '%' }}
                  />
                )
              ) : (
                <i
                  className="chart-column"
                  style={{ height: (numbers[i] * 100) / max + '%' }}
                />
              )}
              {labels.has(i) && (
                <span className="chart-label">
                  {shortDate(row.label).slice(-5)}
                </span>
              )}
            </button>
          ))}
        </div>
        <div
          className="peak-label"
          aria-hidden
          style={{
            left: x + '%',
            top: y + '%',
            transform: 'translate(' + -x + '%,calc(-100% - 13px))',
          }}
        >
          {cost ? cny(current.amount, true) : calls(current.calls) + ' 次'}
        </div>
      </div>
      <footer className="chart-stats">
        <span>
          <Clock3 size={15} />
          {shortDate(current.label)}
        </span>
        <span>
          <b>{cny(current.amount, true)}</b>
        </span>
        <span>
          <b>{calls(current.calls)}</b> 次
        </span>
      </footer>
    </>
  );
}

export function CostTrend({ data }: { data: DeepSeekCostBoard }) {
  const [metric, setMetric] = useState<Metric>('amount');
  const [unit, setUnit] = useState<'hour' | 'day'>(
    data.hourly.length >= 3 ? 'hour' : 'day',
  );
  const series =
    unit === 'hour' && data.hourly.length ? data.hourly : data.series;
  return (
    <section
      className="desk-panel usage-panel"
      data-series={metric === 'calls' ? 'messages' : 'amount'}
    >
      <header>
        <h2>
          <ChartNoAxesCombined />
          变化趋势
        </h2>
        <Segments
          label="趋势指标"
          value={metric}
          onChange={setMetric}
          options={
            [
              { id: 'amount', name: '预估成本' },
              { id: 'calls', name: '调用量' },
            ] as const
          }
        />
      </header>
      <div className="cost-range">
        <span>
          {shortDate(series[0].label)} –{' '}
          {shortDate(series[series.length - 1].label)}
        </span>
        {data.hourly.length >= 3 && (
          <select
            className="desk-button"
            aria-label="趋势粒度"
            value={unit}
            onChange={(e) =>
              setUnit(e.target.value === 'hour' ? 'hour' : 'day')
            }
          >
            <option value="hour">按小时</option>
            <option value="day">按日</option>
          </select>
        )}
      </div>
      {data.amount === null ? (
        <div className="cost-empty">—</div>
      ) : (
        <CostPlot key={unit + metric} series={series} metric={metric} />
      )}
    </section>
  );
}
