import { castMethodName, hexagramName, movingLineNames } from './hexagram.js';

const fields = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const name = (v: unknown) =>
  typeof v === 'string' ? v.trim().slice(0, 64) : '';
const join = (...items: (string | undefined)[]) =>
  items.filter(Boolean).join(' · ');
function clock(raw: unknown) {
  const { year, month, day, hour, minute } = fields(raw);
  if (![year, month, day, hour, minute].every(Number.isInteger)) return '';
  const pad = (v: unknown) => String(v).padStart(2, '0');
  return (
    [year, pad(month), pad(day)].join('-') + ' ' + pad(hour) + ':' + pad(minute)
  );
}
const systems: Record<string, string> = {
  'iching-paipan': '六爻',
  'jingzhan-paipan': '经占',
  'meihua-paipan': '梅花易数',
  'liuren-paipan': '大六壬',
  'qimen-paipan': '奇门遁甲',
  'bazi-paipan': '八字',
  'ziwei-paipan': '紫微斗数',
};
export interface BoardIdentity {
  title: string;
  detail?: string;
  chart_time?: string;
  generation?: number;
}
export const boardLabel = (x: BoardIdentity) =>
  join(
    x.title,
    x.detail,
    x.chart_time,
    x.generation ? '第 ' + x.generation + ' 版' : '',
  );

/** The title is derived from stored facts only. No model text, question or pasted body is copied into a picker. */
export function boardIdentity(
  skill: string,
  raw: unknown,
  fallback = '',
): BoardIdentity {
  const d = fields(raw);
  const system = Object.hasOwn(systems, skill) ? systems[skill] : '';
  const base = { title: fallback.trim() || system || '自贴盘面' };
  const summary = (
    title: string,
    detail: string,
    time: string,
  ): BoardIdentity => ({
    title: join(system, title) || base.title,
    ...(detail ? { detail } : {}),
    ...(time ? { chart_time: time } : {}),
  });
  if (skill.startsWith('user-pasted-board::'))
    return {
      title: join(
        '自贴盘面',
        name(d.category) || name(skill.slice('user-pasted-board::'.length)),
      ),
    };
  if (skill === 'iching-paipan' || skill === 'jingzhan-paipan') {
    const code = name(d.yaoString);
    if (!/^[6789]{6}$/.test(code)) return base;
    const start = hexagramName(d.benGua),
      end = hexagramName(d.zhiGua);
    const moving = movingLineNames(code);
    return summary(
      [start, end !== start && end].filter(Boolean).join(' → ') || code,
      join(
        castMethodName(d.castSource ?? d.method),
        moving.length ? moving.join('、') + '动' : '静卦',
      ),
      clock(d.queryTime),
    );
  }
  if (skill === 'qimen-paipan' && d.排局)
    return summary(
      name(d.排局),
      join(name(d.盘式), name(d.排盘方式)),
      name(d.起局时间),
    );
  if (skill === 'liuren-paipan' && d.dateInfo) {
    const mode = fields(d.input).mode;
    return summary(
      name(fields(d.sanChuan).keTi),
      mode === 'yuejiang'
        ? '古籍式'
        : mode === 'random'
          ? '随机时辰'
          : mode === 'custom'
            ? '指定时间'
            : '正时',
      name(fields(d.dateInfo).date),
    );
  }
  if (skill === 'meihua-paipan' && d.mainHexagram)
    return summary(
      [d.mainHexagram, d.changedHexagram]
        .map((g) => name(fields(g).fullName) || name(fields(g).name))
        .filter(Boolean)
        .join(' → '),
      join(
        name(fields(d.source).label) || castMethodName(d.method),
        Number.isInteger(d.movingLine) ? '第' + d.movingLine + '爻动' : '',
      ),
      name(fields(fields(d.time).solar).text),
    );
  if (skill === 'bazi-paipan' && d.bazi) {
    const b = fields(d.bazi),
      p = fields(b.pillars);
    return summary(
      ['year', 'month', 'day', 'hour']
        .map((k) => name(fields(p[k]).sixtyCycle))
        .filter(Boolean)
        .join(' '),
      name(b.gender),
      name(b.birthTime),
    );
  }
  if (skill === 'ziwei-paipan' && d.solarDate)
    return summary(
      name(d.fiveElementsClass),
      d.earthlyBranchOfSoulPalace
        ? '命宫在' + name(d.earthlyBranchOfSoulPalace)
        : '',
      [name(d.solarDate), name(d.time)].filter(Boolean).join(' '),
    );
  return base;
}
