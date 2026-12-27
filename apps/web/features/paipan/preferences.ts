import type { PaipanCatalogItem } from './api';

const keys: Record<string, string[]> = {
  'iching-paipan': ['method'],
  'jingzhan-paipan': ['method'],
  'bazi-paipan': ['zishiMode', 'childLimitMode', 'decadeCount'],
  'ziwei-paipan': [
    'fixLeap',
    'dayDivide',
    'yearDivide',
    'horoscopeDivide',
    'ageDivide',
  ],
  'qimen-paipan': ['panType'],
  'liuren-paipan': ['method'],
  'meihua-paipan': ['method', 'countMethod'],
};
type Values = Record<string, unknown>;

export function chartPreferences(
  item: PaipanCatalogItem,
  raw: unknown,
): Values {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    !Object.hasOwn(keys, item.skill)
  )
    return {};
  const result: Values = {};
  for (const k of keys[item.skill]) {
    const value = (raw as Values)[k];
    const field = item.parameters?.properties[k];
    if (
      k === 'decadeCount' &&
      field?.type === 'integer' &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= (field.minimum ?? 1) &&
      value <= (field.maximum ?? 15)
    )
      result[k] = value;
    if (
      k === 'fixLeap' &&
      field?.type === 'boolean' &&
      typeof value === 'boolean'
    )
      result[k] = value;
    if (
      typeof value === 'string' &&
      (field?.enum?.includes(value) ||
        (k === 'method' &&
          value === 'coins' &&
          ['iching-paipan', 'jingzhan-paipan'].includes(item.skill)))
    )
      result[k] = value;
  }
  return result;
}
const key = (owner: string, skill: string) =>
  'letfate:chart-options:' + JSON.stringify([owner, skill]);
export function readPreferences(
  owner: string | undefined,
  item: PaipanCatalogItem,
) {
  if (!owner) return {};
  try {
    return chartPreferences(
      item,
      JSON.parse(localStorage.getItem(key(owner, item.skill)) ?? '{}'),
    );
  } catch {
    return {};
  }
}
export function rememberPreference(
  owner: string,
  item: PaipanCatalogItem,
  field: string,
  value: unknown,
) {
  if (
    !owner ||
    !Object.hasOwn(keys, item.skill) ||
    !keys[item.skill].includes(field)
  )
    return;
  const next = chartPreferences(item, { [field]: value });
  if (value !== undefined && !Object.hasOwn(next, field)) return;
  const preferences = readPreferences(owner, item);
  if (preferences[field] === value) return;
  if (value === undefined) delete preferences[field];
  else preferences[field] = value;
  try {
    const storageKey = key(owner, item.skill);
    if (Object.keys(preferences).length)
      localStorage.setItem(storageKey, JSON.stringify(preferences));
    else localStorage.removeItem(storageKey);
  } catch {}
}
