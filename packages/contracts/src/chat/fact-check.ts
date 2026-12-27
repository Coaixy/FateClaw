import type { SessionBoardContext } from '../agent/index.js';
import type { ReadingSource } from './stream.js';
import { readHexagram } from './hexagram.js';

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const places = ['', '坎', '坤', '震', '巽', '中', '乾', '兑', '艮', '离'];
const numeral = '〇一二三四五六七八九';
const lineNames = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
const line = (key: string) =>
  lineNames[
    key === '初'
      ? 0
      : key === '上'
        ? 5
        : Math.max(numeral.indexOf(key), Number(key) || 0) - 1
  ];
const gua =
  '乾坤屯蒙需讼师比小畜履泰否同人大有谦豫随蛊临观噬嗑贲剥复无妄大畜颐大过坎离咸恒遁大壮晋明夷家人睽蹇解损益夬姤萃升困井革鼎震艮渐归妹丰旅巽兑涣节中孚小过既济未济';
const aliases = (full: string) => [
  full,
  full.includes('为') ? full[0] : full.length > 2 ? full.slice(2) : full,
];
export type ChartConflict = {
  boardId: string;
  field: string;
  expected: string;
};

function checkSentence(
  text: string,
  board: SessionBoardContext,
): ChartConflict | undefined {
  const data = record(board.artifactData);
  const conflict = (field: string, expected: string) => ({
    boardId: board.sourceMessageId,
    field,
    expected,
  });
  const cast = readHexagram(board);
  const main = cast?.name ?? record(data.mainHexagram).fullName;
  const changed = cast?.changed ?? record(data.changedHexagram).fullName;
  if (typeof main === 'string' && main) {
    for (const hit of text.matchAll(
      /(本卦|主卦|变卦|之卦)(?:为|是|[：:])(?:《|「)?([\u4e00-\u9fff]{1,5})(?=[》」卦，。；：、]|$)/gu,
    )) {
      const name = hit[2].replace(/卦$/, '');
      if (
        !name ||
        !(
          (name.length <= 2 && gua.includes(name)) ||
          /^[天地雷风水火山泽]{2}.{1,2}$|^[乾坤坎离震艮巽兑]为[天地雷风水火山泽]$/.test(
            name,
          )
        )
      )
        continue;
      const actual = hit[1] === '主卦' || hit[1] === '本卦' ? main : changed;
      if (typeof actual === 'string' && !aliases(actual).includes(name))
        return conflict(hit[1], actual);
    }
    const moves =
      cast?.moving ??
      (typeof data.movingLine === 'number'
        ? [lineNames[data.movingLine - 1]]
        : undefined);
    if (moves) {
      for (const hit of text.matchAll(
        /(?:动爻(?:为|是|在|[：:])第?([初一二三四五六上1-6])爻|(?<!有|共|仅|个|几|多)第?([初二三四五六上1-6])爻(?:发动|为动爻|动)(?!静|否))/gu,
      ))
        if (!moves.includes(line(hit[1] || hit[2])))
          return conflict('动爻', moves.join('、') || '静卦');
      if (
        moves.length &&
        /(?:本卦|此卦|本盘)(?:为|是)?静卦|没有动爻/.test(text)
      )
        return conflict('动爻', moves.join('、'));
    }
  }
  if (cast) {
    for (const hit of text.matchAll(
      /(?:爻码|卦码)(?:为|是|[：:])?([6789]{6})(?!\d)/g,
    ))
      if (hit[1] !== cast.code) return conflict('爻码', cast.code);
    if (cast.liuyao)
      for (const hit of text.matchAll(
        /(世|应)爻?(?:落在|在|为|是|[：:])第?([初一二三四五六上1-6])爻/g,
      )) {
        const expected = hit[1] === '世' ? cast.shi : cast.ying;
        if (line(hit[2]) !== expected) return conflict(hit[1] + '爻', expected);
      }
  }
  if (board.skill === 'qimen-paipan') {
    const pointers = record(data.值符值使);
    for (const hit of text.matchAll(
      /(值符星?|值使门?|[休生伤杜景死惊开]门|天[蓬任冲辅英芮柱心禽])(?:落在|落入|在|落|居|位于|[：:])([坎坤震巽中乾兑艮离])([一二三四五六七八九1-9]?)宫/g,
    )) {
      const [, entity, place, n] = hit;
      if (n && places[Math.max(numeral.indexOf(n), Number(n) || 0)] !== place)
        return conflict('宫号', place + numeral[places.indexOf(place)] + '宫');
      if (entity.startsWith('值')) {
        const pair =
          pointers[entity.startsWith('值符') ? '值符星宫' : '值使门宫'];
        if (
          Array.isArray(pair) &&
          places.includes(pair[1]) &&
          pair[1] !== place &&
          pair[1] !== '中'
        )
          return conflict(entity, pair[1] + '宫');
      } else {
        const door = entity.endsWith('门');
        const match = Object.entries(record(door ? data.门 : data.星)).filter(
          ([, v]) =>
            typeof v === 'string' && v.includes(door ? entity[0] : entity[1]),
        );
        if (match.length === 1 && match[0][0] !== place && entity !== '天禽')
          return conflict(entity, match[0][0] + '宫');
      }
    }
  }
  if (board.skill === 'bazi-paipan') {
    const pillars = record(record(data.bazi).pillars);
    for (const hit of text.matchAll(
      /([年月日时])柱(?:为|是|[：:])?([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])/g,
    )) {
      const expected = record(
        pillars[['year', 'month', 'day', 'hour']['年月日时'.indexOf(hit[1])]],
      ).sixtyCycle;
      if (typeof expected === 'string' && hit[2] !== expected)
        return conflict(hit[1] + '柱', expected);
    }
  }
  if (board.skill === 'ziwei-paipan')
    for (const hit of text.matchAll(
      /([命身])宫(?:在|落在|居|[：:])([子丑寅卯辰巳午未申酉戌亥])(?:宫|位|$)/g,
    )) {
      const expected =
        data[
          hit[1] === '命'
            ? 'earthlyBranchOfSoulPalace'
            : 'earthlyBranchOfBodyPalace'
        ];
      if (typeof expected === 'string' && hit[2] !== expected)
        return conflict(hit[1] + '宫', expected);
    }
  if (board.skill === 'liuren-paipan')
    for (const hit of text.matchAll(
      /([初中末])传(?:为|是|[：:])?([子丑寅卯辰巳午未申酉戌亥])/g,
    )) {
      const row = record(data.sanChuan)[
        ['chuChuan', 'zhongChuan', 'moChuan']['初中末'.indexOf(hit[1])]
      ];
      if (Array.isArray(row) && row[0] && row[0] !== hit[2])
        return conflict(hit[1] + '传', row[0]);
    }
}

// Compare only direct assertions about explicitly resolved boards. Do not try to
// judge interpretations, quoted user text, hypotheticals, or an unlabelled pair.
export function checkChartClaims(
  text: string,
  source: ReadingSource | undefined,
  boards: SessionBoardContext[],
): ChartConflict | undefined {
  const ids =
    source?.boardMessageIds ??
    (source?.boardMessageId ? [source.boardMessageId] : []);
  if (!ids.length) return;
  const targets = ids.map((id) =>
    boards.find(
      (b) => b.sourceMessageId === id && b.source === 'official_paipan',
    ),
  );
  const sentences = text
    .replace(/“[^”]{0,512}”|‘[^’]{0,512}’/g, '')
    .replace(/[*_\x60]/g, '')
    .split(/[，。；！？\n,;!?]/);
  for (const raw of sentences) {
    const part = raw.replace(/\s+/g, '');
    if (
      !part ||
      /假设|例如|比如|若是|如果|是否|并非|不是|不在|不能说|可能|举例|原文|假如/.test(
        part,
      )
    )
      continue;
    const board =
      ids.length === 1
        ? targets[0]
        : part.startsWith('甲盘')
          ? targets[0]
          : part.startsWith('乙盘')
            ? targets[1]
            : undefined;
    if (!board?.artifactData) continue;
    const issue = checkSentence(part, board);
    if (issue) return issue;
  }
}
export const CHART_CONFLICT_MESSAGE =
  '回复中的盘面事实与原盘不一致，已停止展示。本轮未扣积分，请沿用原盘重新解读。';
