import {
  readHexagram,
  fullQimenGodName,
  type Hexagram,
  type SkillContextEntryDto,
} from '@fateclaw/contracts/chat';
import {
  LUOSHU_ORDER,
  GUA_TO_GONG_NUMBER,
  MEN_WUXING,
  STAR_WUXING,
} from '../../utils/chart/qimen-map';

const directions = [
  '东南',
  '正南',
  '西南',
  '正东',
  '中宫',
  '正西',
  '东北',
  '正北',
  '西北',
];
export const lineNames = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
const numerals = '〇一二三四五六七八九';
const field = (x: unknown) => (typeof x === 'string' ? x : '');
function record(x: unknown): Record<string, unknown> {
  return x && typeof x === 'object' && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
}

export interface Palace {
  index: number;
  label: string;
  door: string;
  short: string;
  stars: string[];
  spirit: string;
  direction: string;
}
type Marker = { index: number; name: string };
export interface Compass {
  kind: 'compass';
  cells: Palace[];
  chief: Marker;
  envoy: Marker;
  ju: string;
  yuan: string;
  method: string;
  calendar: string;
  clock: string;
}
export type Cast = Hexagram & { kind: 'cast'; next: string };
export type ReadingBoard = Compass | Cast;

// Decode only fields the official engines actually return. In a flying chart
// the ninth door can occupy the centre and the central door can travel.
function compass(raw: unknown): Compass | undefined {
  const data = record(raw),
    pointers = record(data.值符值使);
  const doors = record(data.门),
    stars = record(data.星),
    spirits = record(data.神);
  const ju = field(data.排局),
    method = field(data.盘式);
  if (!ju || (method !== '转盘' && method !== '鸣法')) return;
  const cells: Palace[] = [];
  for (const [index, key] of LUOSHU_ORDER.entries()) {
    const short = field(doors[key]);
    const center = key === '中' && method === '转盘';
    if (!center && (!short || !Object.hasOwn(MEN_WUXING, short))) return;
    const items = Array.from(field(stars[key]));
    if (
      !center &&
      (!items.length || items.some((v) => !Object.hasOwn(STAR_WUXING, v)))
    )
      return;
    cells.push({
      index,
      label:
        key === '中' ? '中宫' : key + numerals[GUA_TO_GONG_NUMBER[key]] + '宫',
      direction: directions[index],
      short,
      door: short ? short + '门' : '',
      stars: items.map((v) => '天' + v),
      spirit: fullQimenGodName(field(spirits[key])),
    });
  }
  const pointer = (pair: unknown, door: boolean): Marker | undefined => {
    if (!Array.isArray(pair) || pair.length !== 2) return;
    const index = LUOSHU_ORDER.indexOf(pair[1]);
    const cell = cells[index],
      value = field(pair[0]);
    if (!cell || !value) return;
    // In a rotating chart an office may point to the centre even when its
    // star/door is displayed in a host palace. Preserve both facts.
    if (
      index === 4 &&
      method === '转盘' &&
      Object.hasOwn(door ? MEN_WUXING : STAR_WUXING, value)
    )
      return { index, name: door ? value + '门' : '天' + value };
    if (door ? cell.short !== value : !cell.stars.includes('天' + value))
      return;
    return { index, name: door ? cell.door : '天' + value };
  };
  const chief = pointer(pointers.值符星宫, false);
  const envoy = pointer(pointers.值使门宫, true);
  if (!chief || !envoy) return;
  const formatted =
    ju.length === 4 &&
    ['阳', '阴'].includes(ju[0]) &&
    ju[2] === '局' &&
    '上中下'.includes(ju[3]);
  const pillars = field(data.干支);
  return {
    kind: 'compass',
    cells,
    chief,
    envoy,
    method,
    clock: field(data.起局时间),
    ju: formatted ? ju[0] + '遁' + ju.slice(1, 3) : ju,
    yuan: formatted ? ju[3] + '元' : '',
    calendar: [
      field(data.节气),
      ...(pillars.length === 12
        ? [0, 3, 6, 9].map((i) => pillars.slice(i, i + 3))
        : [pillars]),
    ]
      .filter(Boolean)
      .join('　'),
  };
}

export function boardData(
  entry: SkillContextEntryDto,
): ReadingBoard | undefined {
  if (entry.skill === 'qimen-paipan') return compass(entry.artifactData);
  if (entry.skill !== 'iching-paipan' && entry.skill !== 'jingzhan-paipan')
    return;
  // Avoid treating partial or pre-V2 records as fresh receipts.
  const data = record(entry.artifactData);
  for (const gua of [data.benGua, data.zhiGua]) {
    const lines = record(gua).yaoList;
    if (
      lines !== undefined &&
      (!Array.isArray(lines) ||
        lines.length !== 6 ||
        lines.some((x) => !x || typeof x !== 'object'))
    )
      return;
  }
  const cast = readHexagram({
    source: 'official_paipan',
    sourceMessageId: '',
    promptText: '',
    skill: entry.skill,
    artifactData: data,
  });
  if (!cast) return;
  return {
    ...cast,
    kind: 'cast',
    next: Array.from(cast.code, (v) =>
      v === '6' ? '7' : v === '9' ? '8' : v,
    ).join(''),
  };
}

// A marked term or a standalone value must match a complete board fact.
// Never infer user intent from prose or run a tool here.
export function boardTerms(board: ReadingBoard) {
  const terms = new Map<string, number>();
  if (board.kind === 'cast') {
    lineNames.forEach((name, i) => {
      terms.set(name, i);
      if (board.moving.includes(name)) terms.set(name + '动', i);
      if (board.liuyao && board.shi === name) {
        terms.set('世爻', i);
        terms.set('世在' + name, i);
      }
      if (board.liuyao && board.ying === name) {
        terms.set('应爻', i);
        terms.set('应在' + name, i);
      }
    });
    if (board.moving.length === 1)
      terms.set('动爻', lineNames.indexOf(board.moving[0]));
  } else {
    for (const cell of board.cells) {
      if (cell.index === 4) terms.set('中宫', 4);
      if (!cell.short) continue;
      terms.set(cell.label, cell.index);
      terms.set(cell.label[0] + '宫', cell.index);
      terms.set(cell.door, cell.index);
      for (const star of cell.stars) {
        terms.set(star, cell.index);
        terms.set(star + '星', cell.index);
      }
    }
    terms.set('值使', board.envoy.index);
    terms.set('值符', board.chief.index);
    if (board.envoy.index === 4) terms.delete(board.envoy.name);
    if (board.chief.index === 4) {
      terms.delete(board.chief.name);
      terms.delete(board.chief.name + '星');
    }
  }
  return terms;
}
