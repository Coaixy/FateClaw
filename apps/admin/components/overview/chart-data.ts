import type { GlobalStats } from '@/lib/admin-api';

export type Range = 'recent' | '7' | '30';
export type Metric = 'tokens' | 'messages' | 'active_users';
export type Point = {
  key: string;
  label: string;
  interval: string;
  tokens: number;
  messages: number;
  active_users: number;
};

const clock = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function series(
  stats: Pick<GlobalStats, 'recent_activity' | 'usage_series'>,
  range: Range,
): Point[] {
  if (range === 'recent')
    return (stats.recent_activity ?? []).map((p) => {
      const start = Date.parse(p.start);
      const label = clock.format(start);
      const finish = clock.format(
        p.finish ? Date.parse(p.finish) : start + 300000,
      );
      return {
        key: p.start,
        label,
        interval: finish === label ? label + ' 起' : label + ' – ' + finish,
        messages: p.requests,
        tokens: p.tokens,
        active_users: p.active_users,
      };
    });
  return stats.usage_series.slice(-Number(range)).map((p) => ({
    ...p,
    key: p.date,
    label: p.date.slice(5).replace('-', '/'),
    interval: p.date.replaceAll('-', '/'),
  }));
}

export function scale(max: number) {
  const raw = Math.max(1, max / 4);
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = Math.ceil(
    ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => v * unit >= raw) ?? 10) *
      unit,
  );
  return Array.from({ length: 5 }, (_, i) => (4 - i) * step);
}

// Horizontal tangents at the samples keep sparse readings bounded. In
// particular, the area never dips below zero between two quiet intervals.
export function areaLine(values: number[], limit: number) {
  return (
    values
      .map((value, i) => {
        const y = 100 - (value * 100) / limit;
        const x = ((i + 0.5) * 100) / values.length;
        if (!i) return 'M0 ' + y + ' H' + x;
        const middle = (i * 100) / values.length;
        const previousY = 100 - (values[i - 1] * 100) / limit;
        return `C${middle} ${previousY} ${middle} ${y} ${x} ${y}`;
      })
      .join(' ') + ' H100'
  );
}

export function compact(value: number) {
  if (value >= 1_000_000_000) return +(value / 1_000_000_000).toFixed(2) + 'B';
  if (value >= 1_000_000) return +(value / 1_000_000).toFixed(2) + 'M';
  if (value >= 1000) return +(value / 1000).toFixed(2) + 'k';
  return String(value);
}
