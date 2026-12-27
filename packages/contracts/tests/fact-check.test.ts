import { it, expect } from 'vitest';
import { checkChartClaims } from '../src/chat/fact-check.js';
function check(skill: string, data: unknown, text: string) {
  return checkChartClaims(text, { format: 'ink-v1', boardMessageId: 'here' }, [
    {
      source: 'official_paipan',
      sourceMessageId: 'here',
      skill,
      artifactData: data,
      promptText: 'known',
    },
  ]);
}
const rows = (code: string) =>
  Array.from(code, (v, i) => ({
    yaoValue: Number(v),
    position: i + 1,
    isMoving: v === '6',
    shiYing: i === 2 ? '世' : i === 5 ? '应' : '',
  }));
const cast = {
  method: 'manual',
  yaoString: '688878',
  dongYaoCount: 1,
  benGua: { guaName: '比', yaoList: rows('688878') },
  zhiGua: { guaName: '屯', yaoList: rows('788878') },
};
it.each([
  ['世爻在**五爻**。', '世爻'],
  ['应爻在二爻。', '应爻'],
  ['本卦为风雷益。', '本卦'],
  ['变卦是家人。', '变卦'],
  ['三爻动。', '动爻'],
  ['此卦为静卦', '动爻'],
  ['爻码：786877', '爻码'],
])('detects an explicit contradiction %s', (text, field) => {
  expect(check('iching-paipan', cast, text)?.field).toBe(field);
});
it('accepts verified facts and abstains from non-claims', () => {
  for (const t of [
    '本卦：水地比，变卦为水雷屯。初爻动。',
    '世爻在三爻，应爻在上爻。',
    '如果本卦是家人，那就另说。',
    '本卦不是风雷益。',
    '只有一爻动。',
    '请注意**五爻**。',
    '“世爻在五爻”是误读。',
  ])
    expect(check('iching-paipan', cast, t)).toBeUndefined();
});
it.each([
  [
    'qimen-paipan',
    { 值符值使: { 值符星宫: ['芮', '坤'] } },
    '值符在乾六宫',
    '值符',
  ],
  ['qimen-paipan', { 门: { 兑: '开' } }, '开门落入**震三宫**', '开门'],
  [
    'meihua-paipan',
    { mainHexagram: { fullName: '水地比' }, movingLine: 4 },
    '动爻在六爻',
    '动爻',
  ],
  [
    'bazi-paipan',
    { bazi: { pillars: { day: { sixtyCycle: '庚申' } } } },
    '日柱为甲子',
    '日柱',
  ],
  ['ziwei-paipan', { earthlyBranchOfBodyPalace: '寅' }, '身宫在未宫', '身宫'],
  ['liuren-paipan', { sanChuan: { chuChuan: ['午'] } }, '初传为丑', '初传'],
  ['jingzhan-paipan', cast, '本卦为**风雷益**', '本卦'],
] as const)(
  'checks surfaced facts across all chart engines: %s %s',
  (skill, data, text, field) =>
    expect(check(skill, data, text)?.field).toBe(field),
);
