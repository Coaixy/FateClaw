import { describe, expect, it } from 'vitest';
import { chartToolInput } from '#modules/chat/chart-input';
import { runIchingPaipan } from '#modules/chat/paipan-runners/iching';
import { runQimenPaipan } from '#modules/chat/paipan-runners/qimen';

const clock = new Date('2026-12-23T10:30:00+08:00');
describe('structured chart tool arguments', () => {
  it('L01 preserves numbers exactly', async () => {
    const input = chartToolInput(
      'iching-paipan',
      { method: 'three', numbers: [38, 72, 19] },
      clock,
    );
    expect(input).toMatchObject({ method: 'three', numbers: [38, 72, 19] });
    expect(await runIchingPaipan(input)).toMatchObject({
      yaoString: '688878',
      benGua: { guaName: '比' },
      zhiGua: { guaName: '屯' },
    });
  });
  it.each(['dayan', 'lueshifa', 'time'])(
    'accepts a structured method and the server clock: %s',
    (method) => {
      expect(chartToolInput('iching-paipan', { method }, clock)).toEqual({
        method,
        datetime: '2026-12-23 10:30',
      });
    },
  );
  it('L04 retains the entered lines', () => {
    expect(
      chartToolInput(
        'iching-paipan',
        { method: 'manual', yao: '688878' },
        clock,
      ),
    ).toMatchObject({ method: 'manual', yao: '688878' });
  });
  it.each(['iching-paipan', 'jingzhan-paipan'])(
    'keeps one canonical manual input for %s',
    (skill) => {
      const original = { method: 'manual', yao: [8, 9, 8, 8, 8, 8] };
      const expected = {
        method: 'manual',
        yao: '898888',
        datetime: '2026-12-23 10:30',
      };
      for (const yao of [original.yao, 898888, '898888'])
        expect(chartToolInput(skill, { method: 'manual', yao }, clock)).toEqual(
          expected,
        );
      expect(Array.isArray(original.yao)).toBe(true);
    },
  );
  it('Q01 defaults to rotating Qimen at Beijing acceptance time', async () => {
    const input = chartToolInput('qimen-paipan', { panType: '转盘' }, clock);
    expect(input).toEqual({
      solarDate: '2026-12-23',
      panType: '转盘',
      hour: 10,
      minute: 30,
    });
    expect(await runQimenPaipan(input)).toMatchObject({
      排局: '阳七局中',
      值符值使: { 值符星宫: ['英', '震'], 值使门宫: ['景', '离'] },
    });
  });
  it('uses the Qimen registry defaults with an empty object and no extra consent', async () => {
    const now = new Date('2026-12-26T23:30:20+08:00');
    const input = chartToolInput('qimen-paipan', {}, now);
    expect(input).toEqual({ solarDate: '2026-12-26', hour: 23, minute: 30 });
    expect(await runQimenPaipan(input)).toMatchObject({
      盘式: '转盘',
      排局: expect.any(String),
    });
  });
  it.each(['转盘', '鸣法'])(
    'preserves the chosen date, hour zero and style %s',
    async (panType) => {
      const args = { solarDate: '2024-02-29', hour: 0, minute: 0, panType };
      expect(chartToolInput('qimen-paipan', args, clock)).toEqual(args);
      expect(await runQimenPaipan(args)).toMatchObject({ 盘式: panType });
    },
  );
  it.each([
    ['qimen-paipan', { hour: 10 }],
    ['qimen-paipan', { minute: 20 }],
    ['qimen-paipan', { solarDate: '2024-01-12' }],
    ['qimen-paipan', { solarDate: '2025-02-29', hour: 0 }],
    ['qimen-paipan', { userConfirmed: true }],
    ['liuren-paipan', { timeMode: 'custom' }],
    ['liuren-paipan', { solarDate: '2026-01-01' }],
    ['iching-paipan', {}],
    ['iching-paipan', { method: 'three', numbers: [1, 2] }],
    ['iching-paipan', { method: 'three', numbers: [1, 2, 0] }],
    ['iching-paipan', { method: 'three', numbers: [1, '2', 3] }],
    ['iching-paipan', { method: 'dayan', numbers: [1, 2, 3] }],
    ['iching-paipan', { method: 'dayan', yao: '786877' }],
    ['iching-paipan', { method: 'manual', yao: '000000' }],
    ['jingzhan-paipan', { method: 'manual', yao: '678' }],
    ['jingzhan-paipan', { method: 'manual', yao: [8, 9, 8, 8, 8] }],
    ['iching-paipan', { method: 'manual', yao: [8, 9, 8, 8, 8, 5] }],
    ['iching-paipan', { method: 'manual', yao: [8, 9, 8, 8, 8, [8]] }],
    ['iching-paipan', { method: 'manual', yao: [89, 8, 8, 8, 8] }],
    ['iching-paipan', { method: 'manual', yao: 898888.5 }],
    ['iching-paipan', { method: 'manual', numbers: [8, 9, 8, 8, 8, 8] }],
    ['jingzhan-paipan', { method: 'dayan', yao: [8, 9, 8, 8, 8, 8] }],
    ['iching-paipan', { method: 'dayan', datetime: '2024-02-29 24:00' }],
    ['meihua-paipan', { method: 'time', datetime: 'bad' }],
    ['bazi-paipan', { solarDate: '1990-02-30' }],
    ['ziwei-paipan', { bogus: true }],
  ] as const)(
    'returns a parameter error instead of substituting a default: %s %j',
    (skill, args) => {
      expect(() => chartToolInput(skill, args, clock)).toThrow(
        expect.objectContaining({ code: 'PAIPAN.PARAM_INVALID' }),
      );
    },
  );
  it('does not convert a random time into an explicit hour or a historical lunar method into now', () => {
    expect(
      chartToolInput('liuren-paipan', { timeMode: 'random' }, clock),
    ).toEqual({ timeMode: 'random', solarDate: '2026-12-23' });
    const method = {
      method: 'yuejiang',
      yueJiang: '亥',
      shiChen: '未',
      riGanZhi: '丁巳',
    };
    expect(chartToolInput('liuren-paipan', method, clock)).toEqual(method);
  });
});

it('freezes the same Beijing date and minute through midnight and the queue', () => {
  const t = new Date('2026-12-31T16:01:59Z');
  for (const id of ['iching-paipan', 'jingzhan-paipan', 'meihua-paipan'])
    expect(chartToolInput(id, { method: 'time' }, t).datetime).toBe(
      '2027-01-01 00:01',
    );
  for (const id of ['qimen-paipan', 'liuren-paipan']) {
    const first = chartToolInput(id, {}, t);
    expect(first).toMatchObject({
      solarDate: '2027-01-01',
      hour: 0,
      minute: 1,
    });
    expect(chartToolInput(id, first, new Date('2027-01-02T04:30Z'))).toEqual(
      first,
    );
  }
});
