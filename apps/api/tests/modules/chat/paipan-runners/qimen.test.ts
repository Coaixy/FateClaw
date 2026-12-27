import { describe, expect, it } from 'vitest';

import {
  runQimenPaipan,
  type QimenPaipanResult,
} from '#modules/chat/paipan-runners/qimen';

async function runPaipan(
  input: Record<string, unknown> = {},
): Promise<QimenPaipanResult> {
  return runQimenPaipan({
    solarDate: '2026-04-17',
    hour: 14,
    minute: 30,
    ...input,
  });
}

describe('qimen-paipan reference alignment', () => {
  it('keeps all nine Mingfa palaces, separate stars and dark branches', async () => {
    const result = await runPaipan({
      panType: '鸣法',
      solarDate: '2024-12-13',
      hour: 9,
      minute: 31,
    });

    expect(result.盘式).toBe('鸣法');
    expect(result.起局时间).toBe('2024-12-13 09:31');
    expect(result.排盘方式).toBe('拆补');
    expect(result.排局).toBe('阴四局上');
    for (const layer of [
      result.天盘,
      result.地盘,
      result.门,
      result.星,
      result.神,
      result.暗干,
      result.暗支,
    ]) {
      expect(Object.keys(layer ?? {})).toHaveLength(9);
    }
    expect(result.星.中).toBe('任');
    expect(Object.values(result.星)).toContain('禽');
    expect(Object.values(result.星)).not.toContain('芮禽');
    expect(Object.values(result.神)).toContain('太常');
    expect(result.暗干.坤).toBe('癸');
    expect(result.暗支?.坤).toBe('巳');
  });

  it('exposes the corrected 2026-06-04 17:00 sky pan and dark stem data from kinqimen 0.3', async () => {
    const result = await runPaipan({
      solarDate: '2026-06-04',
      hour: 17,
      minute: 0,
    });

    expect(result.干支).toBe('丙午年癸巳月己酉日癸酉时');
    expect(result.排局).toBe('阳五局上');
    expect(result.值符值使).toMatchObject({
      值符天干: ['甲子', '戊'],
      值符星宫: ['禽', '坎'],
      值使门宫: ['死', '中'],
    });
    expect(result.天盘.离).toBe('辛');
    expect(result.地盘.离).toBe('壬');
    expect(result.暗干.离).toBe('戊');
  });

  it('matches the reference qimen core pan data', async () => {
    const result = await runPaipan();

    expect(result.干支).toBe('丙午年壬辰月辛酉日乙未时');
    expect(result.旬首).toBe('甲午');
    expect(result.旬空).toMatchObject({
      年空: '寅卯',
      月空: '午未',
      日空: '子丑',
      时空: '辰巳',
    });
    expect(result.排局).toBe('阳七局下');
    expect(result.值符值使).toMatchObject({
      值符星宫: ['蓬', '乾'],
      值使门宫: ['休', '坤'],
    });
    expect(
      ['坎', '坤', '震', '巽', '中', '乾', '兑', '艮', '离'].map(
        (gong) => result.天盘[gong],
      ),
    ).toEqual(['己', '戊', '丁', '庚', '丙', '辛', '乙', '癸', '壬']);
    expect(
      ['坎', '坤', '震', '巽', '中', '乾', '兑', '艮', '离'].map(
        (gong) => result.地盘[gong],
      ),
    ).toEqual(['辛', '壬', '癸', '丁', '丙', '乙', '戊', '己', '庚']);
  });

  it('matches the reference qimen door star and god pan data', async () => {
    const result = await runPaipan();
    const palaceOrder = ['坎', '坤', '震', '巽', '中', '乾', '兑', '艮', '离'];

    expect(palaceOrder.map((gong) => result.门[gong] ?? '')).toEqual([
      '杜',
      '休',
      '死',
      '惊',
      '',
      '伤',
      '生',
      '景',
      '开',
    ]);
    expect(palaceOrder.map((gong) => result.星[gong] ?? '')).toEqual([
      '任',
      '柱',
      '辅',
      '英',
      '',
      '蓬',
      '心',
      '冲',
      '芮禽',
    ]);
    expect(palaceOrder.map((gong) => result.神[gong] ?? '')).toEqual([
      '腾蛇',
      '九地',
      '六合',
      '白虎',
      '',
      '值符',
      '九天',
      '太阴',
      '玄武',
    ]);
  });

  it('matches the reference qimen yin seven pan data', async () => {
    const result = await runPaipan({
      solarDate: '2026-12-21',
      hour: 23,
      minute: 30,
    });
    const palaceOrder = ['坎', '坤', '震', '巽', '中', '乾', '兑', '艮', '离'];

    expect(result.干支).toBe('丙午年庚子月庚午日丙子时');
    expect(result.旬首).toBe('甲戌');
    expect(result.旬空).toMatchObject({
      年空: '寅卯',
      月空: '辰巳',
      日空: '戌亥',
      时空: '申酉',
    });
    expect(result.排局).toBe('阴七局中');
    expect(result.值符值使).toMatchObject({
      值符星宫: ['心', '离'],
      值使门宫: ['开', '巽'],
    });
    expect(palaceOrder.map((gong) => result.天盘[gong] ?? '')).toEqual([
      '辛',
      '丁',
      '癸',
      '戊',
      '庚',
      '壬',
      '乙',
      '丙',
      '己',
    ]);
    expect(palaceOrder.map((gong) => result.神[gong] ?? '')).toEqual([
      '白虎',
      '九天',
      '太阴',
      '腾蛇',
      '',
      '玄武',
      '九地',
      '六合',
      '值符',
    ]);
  });

  it('matches the reference qimen yin five pan data', async () => {
    const result = await runPaipan({
      solarDate: '2025-07-07',
      hour: 6,
      minute: 0,
    });
    const palaceOrder = ['坎', '坤', '震', '巽', '中', '乾', '兑', '艮', '离'];

    expect(result.干支).toBe('乙巳年癸未月丁丑日癸卯时');
    expect(result.旬首).toBe('甲午');
    expect(result.旬空).toMatchObject({
      年空: '寅卯',
      月空: '申酉',
      日空: '申酉',
      时空: '辰巳',
    });
    expect(result.排局).toBe('阴五局下');
    expect(result.值符值使).toMatchObject({
      值符星宫: ['芮', '离'],
      值使门宫: ['死', '坤'],
    });
    expect(palaceOrder.map((gong) => result.门[gong] ?? '')).toEqual([
      '休',
      '死',
      '伤',
      '杜',
      '',
      '开',
      '惊',
      '生',
      '景',
    ]);
    expect(palaceOrder.map((gong) => result.星[gong] ?? '')).toEqual([
      '任',
      '柱',
      '辅',
      '英',
      '',
      '蓬',
      '心',
      '冲',
      '芮禽',
    ]);
    expect(palaceOrder.map((gong) => result.神[gong] ?? '')).toEqual([
      '白虎',
      '九天',
      '太阴',
      '腾蛇',
      '',
      '玄武',
      '九地',
      '六合',
      '值符',
    ]);
  });
});
