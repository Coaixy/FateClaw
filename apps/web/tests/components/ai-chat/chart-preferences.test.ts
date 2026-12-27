// @vitest-environment jsdom
import { it, expect, afterEach } from 'vitest';
import {
  chartPreferences,
  readPreferences,
  savePreferences,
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
  expect(savePreferences('a', item, form)).toBe(true);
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
  expect(savePreferences('a', item)).toBe(true);
  expect(readPreferences('a', item)).toEqual({});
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
