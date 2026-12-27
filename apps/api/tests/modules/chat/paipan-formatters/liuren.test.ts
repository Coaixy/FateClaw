import { describe, expect, it } from 'vitest';

import { formatLiurenPaipan } from '#modules/chat/paipan-formatters/liuren';

describe('formatLiurenPaipan', () => {
  it('formats empty dun gan as kong and separates jian chu by sky branch', () => {
    const output = formatLiurenPaipan({
      dateInfo: {
        date: '2026-06-15 00:00',
      },
      siKe: {
        ke1: ['亥子', '玄武'],
      },
      sanChuan: {},
      tianDiPan: {
        tianJiang: {
          zi: '玄武',
        },
        tianPan: {
          zi: '亥',
        },
      },
      yinYangGuiRen: {
        yangGuiRen: {
          zi: '青龙',
        },
        yinGuiRen: {
          zi: '玄武',
        },
      },
      dunGan: {
        zi: '无',
        hai: '无',
      },
      jianChu: {
        zi: '执',
      },
      shenSha: [
        {
          name: '驿马',
          value: '申',
        },
      ],
    });

    expect(output).toContain(
      '子宫：昼将：青龙、夜将：玄武、天盘：亥、遁干：空',
    );
    expect(output).toContain(
      '一课：上神：亥、下神：子、昼将：青龙、夜将：玄武、上神遁干：空',
    );
    expect(output).not.toContain('子宫：天将：玄武');
    expect(output).not.toContain('建除：执');
    expect(output).toContain('【建除】\n亥：执');
    expect(output).toContain('【神煞】\n驿马：申');
    expect(output).not.toContain('驿马-申');
  });
});

it('matches each course and passage to the day/night plate over a full month', async () => {
  const { runLiurenPaipan } =
    await import('#modules/chat/paipan-runners/liuren');
  for (let d = 1; d <= 30; d++)
    for (let hour = 0; hour < 24; hour += 2) {
      const chart = await runLiurenPaipan({
        solarDate: '2026-12-' + String(d).padStart(2, '0'),
        hour,
      });
      const text = formatLiurenPaipan(chart)!.split('\n');
      for (const name of [
        '一课',
        '二课',
        '三课',
        '四课',
        '初传',
        '中传',
        '末传',
      ]) {
        const line = text.find((x) => x.startsWith(name + '：'))!;
        const key = Object.entries(chart.tianDiPan.tianPan).find(
          ([, z]) => z === line.match(/(?:上神|传支)：(.)/)?.[1],
        )![0] as keyof typeof chart.tianDiPan.tianPan;
        const { yangGuiRen, yinGuiRen } = chart.yinYangGuiRen;
        expect(line).toContain(
          `昼将：${yangGuiRen[key]}、夜将：${yinGuiRen[key]}`,
        );
      }
    }
});
it('does not guess night from a historical current general', () => {
  const text = formatLiurenPaipan({
    dateInfo: {},
    siKe: { ke1: ['巳乙', '六合'] },
    sanChuan: {},
    tianDiPan: { tianPan: { si: '巳' }, tianJiang: { si: '六合' } },
  });
  expect(text).toContain('当时天将：六合');
  expect(text).not.toContain('夜将');
});
