import { CHART_TITLES } from '../agent/routing.js';
import { chartInputIssue, validChartDate } from './chart-validation.js';
import { castMethodName } from './hexagram.js';

export const chartField = (
  field: unknown,
): field is keyof typeof CHART_TITLES =>
  typeof field === 'string' && Object.hasOwn(CHART_TITLES, field);
export type QuestionField =
  | 'numbers'
  | 'year'
  | 'date'
  | 'time'
  | 'datetime'
  | 'gender'
  | 'number'
  | 'yao'
  | keyof typeof CHART_TITLES;
export function isQuestionField(value: unknown): value is QuestionField {
  return (
    chartField(value) ||
    (typeof value === 'string' &&
      [
        'numbers',
        'year',
        'date',
        'time',
        'gender',
        'number',
        'datetime',
        'yao',
      ].includes(value))
  );
}
export function questionChartInput(
  field: unknown,
  value: string,
): Record<string, unknown> | undefined {
  if (!chartField(field) || !value || value.length > 500) return;
  try {
    const a = JSON.parse(value);
    if (
      !a ||
      typeof a !== 'object' ||
      Array.isArray(a) ||
      chartInputIssue(field, a)
    )
      return;
    if (field === 'bazi-paipan' || field === 'ziwei-paipan') {
      if (
        !validChartDate(a.solarDate) ||
        !Number.isInteger(a.hour) ||
        !['男', '女', 'male', 'female'].includes(a.gender)
      )
        return;
    }
    if (
      (field === 'iching-paipan' || field === 'jingzhan-paipan') &&
      !['three', 'manual', 'array', 'dayan', 'lueshifa', 'time'].includes(
        a.method,
      )
    )
      return;
    if (
      field === 'meihua-paipan' &&
      a.method === 'counts' &&
      (!Number.isInteger(a.upper) || !Number.isInteger(a.lower))
    )
      return;
    return a;
  } catch {
    return;
  }
}
const labels: Record<string, string> = {
  gender: '性别',
  method: '方式',
  timeMode: '起课',
  randomNumber: '随机数',
  panType: '盘式',
  numbers: '报数',
  yao: '爻码',
  countMethod: '取数来源',
  upper: '上卦取数',
  lower: '下卦取数',
  moving: '动爻取数',
  upperTrigram: '上卦',
  lowerTrigram: '下卦',
  movingLine: '动爻',
  yueJiang: '月将',
  shiChen: '占时',
  riGanZhi: '日干支',
  yueLing: '月令',
  zishiMode: '子时换日',
  childLimitMode: '起运',
  decadeCount: '大运步数',
  include: '内容',
  dayDivide: '晚子时',
  yearDivide: '年界',
  horoscopeDivide: '运限分界',
  ageDivide: '小限分界',
  fixLeap: '闰月修正',
  label: '备注',
};
const choices: Record<string, string> = {
  male: '男',
  female: '女',
  early: '按次日',
  late: '按当日',
  default: '默认算法',
  china95: '中国历法 95',
  lunar_sect1: '农历流派一',
  lunar_sect2: '农历流派二',
  bazi: '四柱',
  fortune: '大运流年',
  pattern: '格局',
  forward: '按次日',
  current: '按当日',
  normal: '农历新年',
  exact: '立春',
  birthday: '生日',
  decadal: '大限',
  age: '小限',
  yearly: '流年',
  monthly: '流月',
  daily: '流日',
  hourly: '流时',
  yuejiang: '古籍式',
  now: '当前时间',
  custom: '指定时间',
  random: '随机时辰',
  counts: '数值起卦',
  trigrams: '指定上下卦',
  number: '报数',
  word: '字数',
  sound: '声音',
  object: '物数',
  direction: '方位',
  external: '外应',
};

function displayValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(displayValue).join('、');
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  const text = String(value);
  return Object.hasOwn(choices, text) ? choices[text] : text;
}

export function formatChartAnswer(field: unknown, value: string) {
  const input = questionChartInput(field, value);
  if (!input || !chartField(field)) return '';
  const parts: string[] = [];
  if (typeof input.solarDate === 'string') {
    const time =
      input.hour === undefined
        ? ''
        : ' ' +
          String(input.hour).padStart(2, '0') +
          ':' +
          String(input.minute ?? 0).padStart(2, '0');
    parts.push('公历 ' + input.solarDate + time);
  }
  if (typeof input.datetime === 'string')
    parts.push(input.datetime.replace('T', ' '));
  for (const [key, label] of Object.entries(labels)) {
    const raw = input[key];
    if (raw === undefined) continue;
    let text = key === 'label' ? String(raw) : displayValue(raw);
    if (key === 'method') {
      text =
        field === 'liuren-paipan' && raw === 'time'
          ? '公历起课'
          : (castMethodName(input.coinTosses ? 'coins' : raw) ?? text);
    }
    if (key === 'ageDivide' && raw === 'normal') text = '自然年';
    parts.push(label + ' ' + text);
  }
  const horoscope = input.horoscope;
  if (horoscope && typeof horoscope === 'object' && 'date' in horoscope) {
    parts.push(
      '运盘 ' +
        horoscope.date +
        ('scopes' in horoscope ? ' ' + displayValue(horoscope.scopes) : ''),
    );
  }
  return CHART_TITLES[field] + ' · ' + (parts.join('，') || '当前时间');
}
