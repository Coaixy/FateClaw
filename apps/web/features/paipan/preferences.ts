import type { PaipanCatalogItem } from './api';

const keys: Record<string, string[]> = {
  'iching-paipan': ['method'],
  'jingzhan-paipan': ['method'],
  'bazi-paipan': ['zishiMode', 'childLimitMode'],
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

// Save only supported choices, never the form snapshot. Filter again on read
// so a retired method or a stale browser value cannot bypass the live catalogue.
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
export function savePreferences(
  owner: string,
  item: PaipanCatalogItem,
  draft?: Values,
) {
  if (!owner) return false;
  try {
    const prefs = chartPreferences(item, draft);
    if (!draft) localStorage.removeItem(key(owner, item.skill));
    else if (Object.keys(prefs).length)
      localStorage.setItem(key(owner, item.skill), JSON.stringify(prefs));
    else return false;
    return true;
  } catch {
    return false;
  }
}
