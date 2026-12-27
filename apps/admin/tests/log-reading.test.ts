import { expect, it } from 'vitest';
import {
  attemptLabel,
  chargeLabel,
  durationLabel,
  logPreview,
} from '../app/(dashboard)/logs/log-utils';

it('shows the business result without Markdown or internal markers', () => {
  expect(logPreview('## 提示\n**先休息**\n📥 23 · 📤 50 Finished', 240)).toBe(
    '提示 先休息',
  );
  expect(
    logPreview('图在这里\n```visualization\nvisualization-a123\n```', 240),
  ).toBe('图在这里 [图表]');
  expect(logPreview(null, 96)).toBe('');
  expect(durationLabel(62000)).toBe('1 分 2 秒');
  expect(durationLabel(null)).toBe('耗时未知');
});

it('keeps missing settlement information distinct from free or waived charges', () => {
  const base = {
    charged_coins: null,
    charge_waived: false,
    charge_state: null,
  };
  expect(chargeLabel(base)).toBe('未记录');
  expect(chargeLabel({ ...base, charge_state: 'pending' })).toBe('待结算');
  expect(chargeLabel({ ...base, charge_waived: true })).toBe('已免扣费');
  expect(chargeLabel({ ...base, charged_coins: 0 })).toBe('未扣费');
  expect(chargeLabel({ ...base, charged_coins: 0.02 })).toBe('0.02 积分');
});

it('uses bounded readable explanations for each attempted node', () => {
  expect(attemptLabel('failure', 'network')).toBe('连接失败');
  expect(attemptLabel('failure', 'rate_limit')).toBe('调用限流');
  expect(attemptLabel('cancelled')).toBe('已停止');
  expect(attemptLabel('unknown')).toBe('待核对');
  expect(attemptLabel('failure', 'raw details')).toBe('调用失败');
  expect(logPreview('示例内容', 2)).toBe('示例…');
});
