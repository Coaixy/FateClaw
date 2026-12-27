import { describe, expect, it } from 'vitest';

import { PAIPAN_SHEET_HELPERS as helpers } from '@/components/ai-chat/paipan-sheet-helpers';

describe('chart method submissions', () => {
  it('retains the selected Mingfa method when using the current time', () => {
    expect(
      helpers.buildSubmitInputForSkill('qimen-paipan', {
        $useCurrentTime: true,
        panType: '鸣法',
        solarDate: '2026-06-02',
        hour: 12,
      }),
    ).toEqual({ panType: '鸣法' });
  });

  it('submits ancient inputs independently of stale time-mode fields', () => {
    const draft = {
      method: 'yuejiang',
      yueJiang: '亥',
      shiChen: '未',
      riGanZhi: '丁巳',
      $useCurrentTime: true,
      $liurenTimeMode: 'random',
      solarDate: '2026-06-02',
      hour: 12,
      randomNumber: 8848,
    };
    expect(helpers.validateDraftForSkill('liuren-paipan', draft)).toBeNull();
    expect(helpers.buildSubmitInputForSkill('liuren-paipan', draft)).toEqual({
      method: 'yuejiang',
      yueJiang: '亥',
      shiChen: '未',
      riGanZhi: '丁巳',
    });
    expect(
      helpers.validateDraftForSkill('liuren-paipan', {
        ...draft,
        riGanZhi: '丁午',
      }),
    ).toBeTruthy();
  });
});

describe('electronic coin casting', () => {
  const skill = 'iching-paipan';
  const rolls = [
    [2, 2, 2],
    [2, 3, 2],
    [3, 2, 3],
    [3, 3, 3],
    [3, 2, 2],
    [3, 3, 2],
  ];
  it('uses the exact six tosses bottom first without leaking drafts from other methods', () => {
    const draft = {
      method: 'coins',
      $tosses: rolls,
      yao: '999999',
      numbers: [2, 3, 4],
      datetime: '2026-12-26 09:49',
      $useCurrentTime: false,
    };
    expect(helpers.validateDraftForSkill(skill, draft)).toBeNull();
    expect(helpers.buildSubmitInputForSkill(skill, draft)).toEqual({
      method: 'manual',
      yao: '678978',
      coinTosses: rolls,
      datetime: draft.datetime,
    });
    expect(
      helpers.buildSubmitInputForSkill(skill, {
        ...draft,
        method: 'manual',
        $useCurrentTime: true,
      }),
    ).toEqual({ method: 'manual', yao: '999999' });
    expect(
      helpers.buildSubmitInputForSkill(skill, {
        ...draft,
        method: 'three',
        $useCurrentTime: true,
      }),
    ).toEqual({ method: 'three', numbers: [2, 3, 4] });
  });
  it('rejects partial, malformed and extra tosses even with a valid manual draft', () => {
    for (const $tosses of [
      rolls.slice(0, 5),
      [...rolls, [2, 2, 2]],
      [...rolls.slice(1), [3, 1, 3]],
      [...rolls.slice(1), [3, 3]],
    ]) {
      expect(
        helpers.validateDraftForSkill(skill, {
          method: 'coins',
          $tosses,
          yao: '777777',
        }),
      ).toBeTruthy();
    }
  });
});

it('validates actual calendar days and active cast numbers', () => {
  expect(
    helpers.validateDraftForSkill('qimen-paipan', {
      $useCurrentTime: false,
      solarDate: '2026-02-29',
      hour: 9,
    }),
  ).toContain('日期');
  for (const n of [-1, 0, 1.5])
    expect(
      helpers.validateDraftForSkill('iching-paipan', {
        method: 'three',
        numbers: [5, n, 9],
      }),
    ).toContain('第 2 个');
});
