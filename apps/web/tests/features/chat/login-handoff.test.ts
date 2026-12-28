import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  bindLoginDraft,
  readPendingPreview,
  finishPendingPreview,
  guestPreviewExpiresAt,
  clearLoginDraft,
  stageLoginDraft,
  takeGuestPreview,
  takeLoginDraft,
} from '@/features/chat/login-handoff';

beforeEach(() => {
  const entries = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => entries.get(key),
    setItem: (key: string, value: string) => entries.set(key, value),
    removeItem: (key: string) => entries.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

function guestCast(skill = 'iching-paipan', lifetime = 30_000) {
  return {
    previewResult: {
      previewId: 'cast-1',
      expiresAt: new Date(Date.now() + lifetime).toISOString(),
      skillContextEntry: { skill, output: '爻码 798778' },
    },
    draft: {
      method: 'coins',
      $tosses: [
        [2, 2, 3],
        [3, 3, 3],
        [3, 2, 3],
        [2, 2, 3],
        [3, 2, 2],
        [3, 3, 2],
      ],
      $useCurrentTime: false,
      datetime: '2026-12-26 10:40',
    },
    openLine: 3,
  };
}

it('returns the exact guest cast, time and expanded line once on login cancellation', () => {
  const cast = guestCast();
  stageLoginDraft('问题', cast);
  expect(guestPreviewExpiresAt()).toBe(
    Date.parse(cast.previewResult.expiresAt),
  );
  expect(takeGuestPreview()).toEqual(cast);
  expect(guestPreviewExpiresAt()).toBeUndefined();
  expect(takeGuestPreview()).toBeNull();
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-1')).toBeNull();
});

it('only offers a return to an unclaimed, unexpired chart in this tab', () => {
  stageLoginDraft('问题');
  expect(guestPreviewExpiresAt()).toBeUndefined();
  stageLoginDraft('', guestCast('iching-paipan', -1000));
  expect(guestPreviewExpiresAt()).toBeUndefined();
  stageLoginDraft('问题', guestCast());
  bindLoginDraft('user-1');
  expect(guestPreviewExpiresAt()).toBeUndefined();
  expect(takeLoginDraft('user-1')?.previewId).toBe('cast-1');
});

it.each(['bazi', 'ziwei', 'qimen', 'liuren', 'meihua', 'jingzhan'])(
  'restores the original %s preview and its form without recalculation',
  (system) => {
    const preview = {
      previewResult: {
        previewId: 'test-' + system,
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
        skillContextEntry: {
          skill: system + '-paipan',
          output: '原盘',
          artifactData: { title: system, result: [2, 1, 3] },
        },
      },
      draft: { solarDate: '1998-04-29', hour: 0, minute: 37 },
    };
    stageLoginDraft('问题', preview);
    expect(takeGuestPreview()).toEqual(preview);
    expect(takeGuestPreview()).toBeNull();
  },
);

it('hands off only the question and preview ID after login', () => {
  stageLoginDraft('问题', guestCast());
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-1')).toEqual({
    owner: 'user-1',
    question: '问题',
    previewId: 'cast-1',
    expiresAt: expect.any(Number),
  });
});

it('does not reopen expired, bound, cleared or unrelated previews for a guest', () => {
  stageLoginDraft('', guestCast('iching-paipan', -1000));
  expect(takeGuestPreview()).toBeNull();
  stageLoginDraft('', guestCast());
  bindLoginDraft('user-1');
  expect(takeGuestPreview()).toBeNull();
  stageLoginDraft('', guestCast());
  clearLoginDraft();
  expect(takeGuestPreview()).toBeNull();
  stageLoginDraft('', guestCast('unknown-paipan'));
  expect(takeGuestPreview()).toBeNull();
});

it('recovers a guest preview only on the next login, once', () => {
  stageLoginDraft('问题', {
    previewId: 'reference',
    expiresAt: new Date(Date.now() + 30000).toISOString(),
  });
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-1')).toMatchObject({
    question: '问题',
    previewId: 'reference',
  });
  expect(takeLoginDraft('user-1')).toBeNull();
});
it('discards handoffs on expiry, logout, unbound or different login', () => {
  stageLoginDraft('expired', {
    previewId: 'ref',
    expiresAt: new Date(0).toISOString(),
  });
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-1')).toBeNull();
  stageLoginDraft('unbound');
  expect(takeLoginDraft('user-1')).toBeNull();
  stageLoginDraft('other');
  bindLoginDraft('user-1');
  expect(takeLoginDraft('user-2')).toBeNull();
  stageLoginDraft('logout');
  bindLoginDraft('user-1');
  clearLoginDraft();
  expect(takeLoginDraft('user-1')).toBeNull();
});

it('keeps only the unclaimed preview reference after consuming the original question', () => {
  stageLoginDraft('试题', guestCast());
  bindLoginDraft('u');
  expect(takeLoginDraft('u')?.question).toBe('试题');
  expect(takeLoginDraft('u')).toBeNull();
  expect(readPendingPreview('u')).toEqual({
    owner: 'u',
    previewId: 'cast-1',
    expiresAt: expect.any(Number),
  });
  finishPendingPreview('wrong');
  expect(readPendingPreview('u')?.previewId).toBe('cast-1');
  finishPendingPreview('cast-1');
  expect(readPendingPreview('u')).toBeNull();
});
it('discards unclaimed identifiers on account change, expiry and logout', () => {
  const prepare = () => {
    stageLoginDraft('问', guestCast());
    bindLoginDraft('u');
    takeLoginDraft('u');
  };
  prepare();
  expect(readPendingPreview('other')).toBeNull();
  expect(readPendingPreview('u')).toBeNull();
  prepare();
  clearLoginDraft();
  expect(readPendingPreview('u')).toBeNull();
  prepare();
  vi.useFakeTimers();
  try {
    vi.advanceTimersByTime(40000);
    expect(readPendingPreview('u')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});
