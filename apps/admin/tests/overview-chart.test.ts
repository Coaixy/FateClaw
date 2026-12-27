import { describe, expect, it } from 'vitest';
import {
  areaLine,
  compact,
  scale,
  series,
} from '@/components/overview/chart-data';

describe('overview trend', () => {
  it('retains empty intervals, aligns readings, and switches to daily messages for daily ranges', () => {
    const stats = {
      recent_activity: [
        {
          start: '2026-12-26T01:02:13Z',
          finish: '2026-12-26T01:05:00Z',
          requests: 0,
          tokens: 0,
          active_users: 0,
        },
        {
          start: '2026-12-26T01:05:00Z',
          finish: '2026-12-26T01:05:45Z',
          requests: 5,
          tokens: 9000,
          active_users: 2,
        },
      ],
      usage_series: Array.from({ length: 30 }, (_, i) => ({
        date: '2026-11-' + String(i + 1).padStart(2, '0'),
        messages: i,
        active_users: 0,
        tokens: 0,
      })),
    };
    const recent = series(stats, 'recent');
    expect(recent[0].messages).toBe(0);
    expect(recent[0].interval.endsWith(recent[1].label)).toBe(true);
    expect(recent[1].interval).toBe(recent[1].label + ' 起');
    expect(recent[1]).toMatchObject({
      messages: 5,
      tokens: 9000,
      active_users: 2,
    });
    expect(series(stats, '7').map((p) => p.messages)).toEqual([
      23, 24, 25, 26, 27, 28, 29,
    ]);
    expect(series(stats, '30')).toHaveLength(30);
  });
  it('uses a nonzero axis and leaves zero-height gaps between spikes', () => {
    expect(scale(0)).toEqual([4, 3, 2, 1, 0]);
    for (const n of [1, 5, 39, 148000, 45678901]) {
      const ticks = scale(n);
      expect(ticks[0]).toBeGreaterThanOrEqual(n);
      expect(ticks[4]).toBe(0);
      expect(ticks.every(Number.isInteger)).toBe(true);
      expect(new Set(ticks.map(compact)).size).toBe(5);
    }
    const line = areaLine([0, 80, 0, 0], 80);
    expect(line).toContain('C75 100 75 100 87.5 100');
    expect(line).not.toMatch(/NaN|Infinity/);
  });
});
