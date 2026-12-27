import { it, expect } from 'vitest';
import { boardIdentity, boardLabel } from '../src/chat/board-identity.js';
it('distinguishes casts by names, method, movement and actual civil time', () => {
  const raw = {
    yaoString: '688878',
    method: 'manual',
    castSource: 'coins',
    benGua: { guaName: '水地比' },
    zhiGua: { guaName: '水雷屯' },
    queryTime: { year: 2026, month: 2, day: 4, hour: 8, minute: 0 },
  };
  expect(boardLabel(boardIdentity('iching-paipan', raw))).toBe(
    '六爻 · 水地比 → 水雷屯 · 电子摇卦 · 初爻动 · 2026-02-04 08:00',
  );
  expect(
    boardLabel(
      boardIdentity('jingzhan-paipan', {
        ...raw,
        yaoString: '888878',
        zhiGua: raw.benGua,
      }),
    ),
  ).toContain('静卦');
});
it('does not use private pasted content in the title and degrades on archives', () => {
  expect(
    boardIdentity('user-pasted-board::八字', {
      content: 'private',
      question: 'secret',
    }),
  ).toEqual({ title: '自贴盘面 · 八字' });
  expect(boardIdentity('liuren-paipan', null, '旧盘')).toEqual({
    title: '旧盘',
  });
});
