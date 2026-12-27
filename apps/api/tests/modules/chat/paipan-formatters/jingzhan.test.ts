import { readHexagram, describeHexagram } from '@fateclaw/contracts/chat';
import { describe, expect, it } from 'vitest';

import { formatJingzhanPaipan } from '#modules/chat/paipan-formatters/jingzhan';
import { runJingzhanPaipan } from '#modules/chat/paipan-runners/jingzhan';

describe('formatJingzhanPaipan 高岛易断解读小节', () => {
  it('存在 gaoDaoYiDuan 时输出本卦总论与逐条动爻详解', async () => {
    const pan = await runJingzhanPaipan({
      method: 'manual',
      yao: '789678',
      datetime: '2026-04-17 14:30',
    });
    const withGaoDaoYiDuan = {
      ...JSON.parse(JSON.stringify(pan)),
      gaoDaoYiDuan: {
        guaName: '既济',
        intro: '既济卦总论示例',
        movingLines: [
          {
            line: 3,
            title: '九三：高宗伐鬼方，三年克之，小人勿用。',
            xiang: '象曰：三年克之，惫也。',
            commentary: '逐句详解示例',
          },
        ],
      },
    };

    const output = formatJingzhanPaipan(withGaoDaoYiDuan);

    expect(output).toContain('【高岛易断解读】');
    expect(output).toContain('本卦总论：既济卦总论示例');
    expect(output).toContain('三爻辞：九三：高宗伐鬼方，三年克之，小人勿用。');
    expect(output).toContain('三爻象：象曰：三年克之，惫也。');
    expect(output).toContain('三爻详解：逐句详解示例');
  });

  it('不存在 gaoDaoYiDuan 时不输出该小节（如大衍筮法等起卦方式）', async () => {
    const pan = await runJingzhanPaipan({
      method: 'manual',
      yao: '789678',
      datetime: '2026-04-17 14:30',
    });

    const output = formatJingzhanPaipan(JSON.parse(JSON.stringify(pan)));

    expect(output).not.toContain('【高岛易断解读】');
  });
});

describe('经占取辞与实际爻位', () => {
  const manual = (yao: string) =>
    runJingzhanPaipan({ method: 'manual', yao, datetime: '2026-12-26 23:30' });

  it('uses the actual verse for the one changing line rather than an inverted label', async () => {
    const pan = await manual('898888');
    const output = formatJingzhanPaipan(pan);
    const cast = readHexagram({
      sourceMessageId: 'one',
      source: 'official_paipan',
      skill: 'jingzhan-paipan',
      artifactData: pan,
      promptText: output,
    });
    expect(describeHexagram(cast!)).toContain(
      '初爻=8（静）、二爻=9（动）、三爻=8（静）',
    );
    expect(pan.explanation).toContain(pan.benGua.yaoCi[1]);
    expect(pan.explanation).not.toContain('二九');
    expect(output).toContain('本卦二爻：九二：在师中');
    expect(output).toContain('起卦方式：手动录入');
    expect(output).not.toContain('二九');
  });

  it.each([1, 2, 3, 4, 5, 6])(
    'takes the verse at position %i from the engine',
    async (position) => {
      for (const value of ['6', '9']) {
        const code = Array.from({ length: 6 }, (_, i) =>
          i + 1 === position ? value : '8',
        ).join('');
        const pan = await manual(code);
        expect(pan.explanation).toContain(pan.benGua.yaoCi[position - 1]);
        expect(pan.yaoString).toBe(code);
      }
    },
  );

  it.each([
    ['996677', [5, 6]],
    ['699997', [6]],
  ] as const)(
    'selects the stationary positions in the changed board for %s',
    async (code, positions) => {
      const pan = await manual(code);
      const output = formatJingzhanPaipan(pan);
      for (const i of positions)
        expect(output).toContain(pan.zhiGua.yaoCi[i - 1]);
      expect(output).not.toContain('变卦初爻：');
      expect(output).not.toContain('本卦初爻：');
    },
  );
});
