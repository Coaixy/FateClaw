import { describe, expect, it } from 'vitest';
import { parseChartIntent } from '@fateclaw/contracts/chat';
import { authorizedChartInput } from '#modules/chat/authorized-chart';
import { runIchingPaipan } from '#modules/chat/paipan-runners/iching';
import { runQimenPaipan } from '#modules/chat/paipan-runners/qimen';

const clock = new Date('2026-12-23T10:30:00+08:00');
describe('user-authorized chart commands', () => {
  it('L01 runs the original numbers, even when the proposal is random', async () => {
    const input = authorizedChartInput(
      'iching-paipan',
      { method: 'dayan' },
      '六爻报数38 72 19，问周五复试',
      clock,
    );
    expect(input).toMatchObject({ method: 'three', numbers: [38, 72, 19] });
    expect(await runIchingPaipan(input)).toMatchObject({
      yaoString: '688878',
      benGua: { guaName: '比' },
      zhiGua: { guaName: '屯' },
    });
  });
  it('L04 retains the entered lines', () => {
    expect(parseChartIntent('我自己摇的，初爻到上爻是 688878')).toMatchObject({
      kind: 'create',
      input: { method: 'manual', yao: '688878' },
    });
  });
  it('Q01 freezes Beijing time and ignores model defaults', async () => {
    const input = authorizedChartInput(
      'qimen-paipan',
      { panType: '鸣法', hour: 19 },
      '按现在起个奇门转盘',
      clock,
    );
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
  it.each([
    '最近在准备复试，有点紧张',
    '起个卦',
    '给我起卦',
    '大衍是什么意思',
    '再看看世爻',
    '如何用大衍随机起一卦',
    '不要用大衍起一卦',
    '“用大衍起一卦”这句话举例',
    '如果用大衍起一卦呢',
    '上次那张呢',
    '六爻报数38 72',
  ])('never authorizes random casting for %s', (question) => {
    expect(() =>
      authorizedChartInput(
        'iching-paipan',
        { method: 'dayan' },
        question,
        clock,
      ),
    ).toThrow();
  });
  it('L06 permits a new explicitly requested draw', () => {
    expect(parseChartIntent('重新用大衍另起一卦')).toMatchObject({
      kind: 'create',
      input: { method: 'dayan' },
    });
  });
});
