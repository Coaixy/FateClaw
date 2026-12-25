import { describe, it, expect } from 'vitest';
import { parseChartIntent } from '@fateclaw/contracts/chat';
import {
  continueChart,
  readPendingChart,
} from '@/features/chat/chart-clarification';

describe('LetFate chart clarification before sending', () => {
  it('L02 completes numbers after a reload without losing the question', () => {
    const method = continueChart(null, '想用六爻看看复试', 1);
    expect(method.next?.field).toBe('method');
    const numbers = continueChart(method.next!, '报数 38 72', 2);
    expect(numbers.next?.values).toEqual([38, 72]);
    const raw = JSON.stringify(numbers.next);
    expect(readPendingChart(raw, 1800003)).toBeNull();
    const ready = continueChart(readPendingChart(raw, 3), '19', 3);
    expect(ready.message).toContain('复试');
    expect(parseChartIntent(ready.message!)).toEqual({
      kind: 'create',
      skill: 'iching-paipan',
      input: { method: 'three', numbers: [38, 72, 19] },
    });
  });
  it('L03 drops an earlier action when a user changes topic', () => {
    const first = continueChart(null, '起个卦');
    expect(first.next?.field).toBe('method');
    expect(continueChart(first.next!, '先不用了，世爻是什么意思')).toEqual({
      message: '先不用了，世爻是什么意思',
    });
    expect(continueChart(first.next!, '取消')).toEqual({});
  });
  it('Q02 asks for the year before a precise date', () => {
    const first = continueChart(null, '按12月13日9点31分起个鸣法飞盘');
    expect(first.next?.field).toBe('year');
    const ready = continueChart(first.next!, '2024 年，北京时间');
    expect(parseChartIntent(ready.message!)).toEqual({
      kind: 'create',
      skill: 'qimen-paipan',
      input: { panType: '鸣法', solarDate: '2024-12-13', hour: 9, minute: 31 },
    });
  });
});
