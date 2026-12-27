import { it, expect, afterEach } from 'vitest';
import {
  chartPreferences,
  readPreferences,
  rememberPreference,
} from '@/features/paipan/preferences';
import type { PaipanCatalogItem } from '@/features/paipan/api';
import {
  INITIAL_PAIPAN_SHEET_STATE as initial,
  paipanSheetReducer,
} from '@/components/ai-chat/paipan-sheet-state';
afterEach(() => localStorage.clear());
const item: PaipanCatalogItem = {
  name: '六爻',
  skill: 'iching-paipan',
  description: '',
  parameters: {
    type: 'object',
    properties: {
      method: {
        type: 'string',
        description: '选项',
        enum: ['three', 'manual'],
      },
    },
  },
};
it('saves chosen options only, never raw birth facts, casts or random numbers', () => {
  const form = {
    datetime: '1990-05-06',
    gender: '女',
    method: 'three',
    numbers: [1, 2, 3],
    $tosses: [[2, 2, 2]],
    yao: '688878',
  };
  expect(readPreferences('a', item)).toEqual({});
  for (const [field, value] of Object.entries(form))
    rememberPreference('a', item, field, value);
  expect(readPreferences('a', item)).toEqual({ method: 'three' });
  expect(readPreferences('b', item)).toEqual({});
  expect(readPreferences('a', { ...item, parameters: undefined })).toEqual({});
  const sheet = paipanSheetReducer(initial, {
    type: 'pick',
    item,
    preferences: readPreferences('a', item),
  });
  expect(sheet.draft).toMatchObject({ method: 'three', $useCurrentTime: true });
  expect(sheet.draft.numbers).toBeUndefined();
  expect(readPreferences('a', { ...item, skill: 'jingzhan-paipan' })).toEqual(
    {},
  );
  rememberPreference('a', item, 'method', 'coins');
  expect(readPreferences('a', item)).toEqual({ method: 'coins' });
  expect(readPreferences(undefined, item)).toEqual({});
  expect(localStorage.getItem(localStorage.key(0)!)).toBe('{"method":"coins"}');
});
it('keeps only explicit calendar choices, including false', () => {
  expect(
    chartPreferences(
      {
        ...item,
        skill: 'ziwei-paipan',
        parameters: {
          type: 'object',
          properties: {
            fixLeap: { type: 'boolean', description: '开关' },
            dayDivide: {
              type: 'string',
              description: '选项',
              enum: ['current'],
            },
          },
        },
      },
      {
        fixLeap: false,
        dayDivide: 'current',
        solarDate: '1988-01-01',
        hour: 4,
      },
    ),
  ).toEqual({ fixLeap: false, dayDivide: 'current' });
});

it('updates one advanced option at a time and drops cleared or unavailable values', () => {
  const bazi: PaipanCatalogItem = {
    ...item,
    skill: 'bazi-paipan',
    parameters: {
      type: 'object',
      properties: {
        decadeCount: {
          type: 'integer',
          minimum: 1,
          maximum: 15,
          description: '',
        },
        zishiMode: { type: 'string', enum: ['early', 'late'], description: '' },
      },
    },
  };
  rememberPreference('a', bazi, 'zishiMode', 'late');
  rememberPreference('a', bazi, 'decadeCount', 12);
  rememberPreference('a', bazi, 'decadeCount', 16);
  rememberPreference('a', bazi, 'gender', '女');
  expect(readPreferences('a', bazi)).toEqual({
    zishiMode: 'late',
    decadeCount: 12,
  });
  rememberPreference('a', bazi, 'decadeCount', undefined);
  expect(readPreferences('a', bazi)).toEqual({ zishiMode: 'late' });
});
