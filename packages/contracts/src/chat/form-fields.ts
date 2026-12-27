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
const friendly: Record<string, string> = {
  datetime: '时间',
  solarDate: '日期',
  hour: '时',
  minute: '分',
  gender: '性别',
  method: '方式',
  yao: '爻码',
  numbers: '数字',
  panType: '盘式',
  timeMode: '时间方式',
  upper: '上卦',
  lower: '下卦',
  moving: '动爻',
  coinTosses: '铜钱',
  randomNumber: '随机数',
  zishiMode: '子时规则',
  childLimitMode: '起运',
  dayDivide: '换日',
  fixLeap: '闰月修正',
};
export function formatChartAnswer(field: unknown, value: string) {
  const input = questionChartInput(field, value);
  if (!input || !chartField(field)) return '';
  const parts = Object.entries(input).map(([k, v]) => {
    const text =
      k === 'method'
        ? (castMethodName(input.coinTosses ? 'coins' : v) ?? v)
        : v;
    return (
      (Object.hasOwn(friendly, k) ? friendly[k] : k) +
      ' ' +
      (typeof text === 'object' ? JSON.stringify(text) : String(text))
    );
  });
  return CHART_TITLES[field] + ' · ' + (parts.join('，') || '当前时间');
}
