import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRedis } = vi.hoisted(() => {
  type Entry = { value: string; expiresAt: number | null };
  const store = new Map<string, Entry>();

  const redis = {
    store,
    async del(...keys: string[]) {
      let deleted = 0;
      for (const key of keys) {
        if (store.delete(key)) deleted += 1;
      }
      return deleted;
    },
    async expire(key: string, ttlSeconds: number) {
      const entry = store.get(key);
      if (!entry) return 0;
      entry.expiresAt = Date.now() + ttlSeconds * 1000;
      return 1;
    },
    async get(key: string) {
      const entry = store.get(key);
      if (!entry) return null;
      if (entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    async incr(key: string) {
      const entry = store.get(key);
      const nextValue = Number(entry?.value ?? '0') + 1;
      store.set(key, {
        value: String(nextValue),
        expiresAt: entry?.expiresAt ?? null,
      });
      return nextValue;
    },
    async set(
      key: string,
      value: string,
      exFlag?: 'EX',
      ttlSeconds?: number,
      nxFlag?: 'NX',
    ) {
      if (nxFlag === 'NX' && store.has(key)) return null;
      store.set(key, {
        value,
        expiresAt:
          exFlag === 'EX' ? Date.now() + (ttlSeconds ?? 0) * 1000 : null,
      });
      return 'OK';
    },
  };

  return { mockRedis: redis };
});

vi.mock('#infrastructure/config', () => ({
  JWT_SECRET: 'test-jwt-secret',
}));

vi.mock('#infrastructure/redis', () => ({
  getRedis: vi.fn(() => mockRedis),
}));

import { generateCaptcha, verifyCaptcha } from '#interfaces/http/captcha';

const CLIENT_ID = '04cc9159-75fa-43f1-9e56-6265e2a8e190';

function extractCaptchaText(svg: string): string {
  return [...svg.matchAll(/<text\b[^>]*>([^<])<\/text>/g)]
    .map((match) => match[1])
    .join('');
}

describe('captcha', () => {
  beforeEach(() => {
    mockRedis.store.clear();
  });

  it('stores answer material in Redis instead of exposing it in the token', async () => {
    const challenge = await generateCaptcha(CLIENT_ID);
    const [challengeId] = challenge.token.split('.');

    expect(challengeId).toMatch(/^[0-9a-f]{32}$/);
    expect(challenge.token).not.toContain('"h"');
    expect(challenge.token).not.toContain('"n"');

    const state = JSON.parse(
      mockRedis.store.get(`captcha:challenge:${challengeId}`)?.value ?? '{}',
    ) as Record<string, unknown>;
    expect(state.h).toEqual(expect.any(String));
    expect(state.n).toEqual(expect.any(String));
    expect(state.clientHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(state)).not.toContain(CLIENT_ID);
    expect(
      mockRedis.store.get(`captcha:challenge:${challengeId}:attempts`)?.value,
    ).toBe('0');
  });

  it('rejects a different page even with the correct answer, leaving the original challenge usable', async () => {
    const challenge = await generateCaptcha(CLIENT_ID);
    const answer = extractCaptchaText(challenge.svg);
    await expect(
      verifyCaptcha(
        challenge.token,
        answer,
        'a27d658f-297f-4251-881a-a4347b94cd62',
      ),
    ).resolves.toEqual({ ok: false, reason: 'client_mismatch' });
    await expect(
      verifyCaptcha(challenge.token, answer, CLIENT_ID),
    ).resolves.toEqual({ ok: true });
  });

  it('expires the challenge after two minutes even on the same page', async () => {
    vi.useFakeTimers();
    try {
      const challenge = await generateCaptcha(CLIENT_ID);
      vi.advanceTimersByTime(120_000);
      await expect(
        verifyCaptcha(
          challenge.token,
          extractCaptchaText(challenge.svg),
          CLIENT_ID,
        ),
      ).resolves.toEqual({ ok: false, reason: 'expired_or_consumed' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts wrong answers and rejects attempts after the limit', async () => {
    const challenge = await generateCaptcha(CLIENT_ID);

    await expect(
      verifyCaptcha(challenge.token, 'wrong-1', CLIENT_ID),
    ).resolves.toEqual({ ok: false, reason: 'wrong_answer' });
    await expect(
      verifyCaptcha(challenge.token, 'wrong-2', CLIENT_ID),
    ).resolves.toEqual({ ok: false, reason: 'wrong_answer' });
    await expect(
      verifyCaptcha(challenge.token, 'wrong-3', CLIENT_ID),
    ).resolves.toEqual({ ok: false, reason: 'wrong_answer' });
    await expect(
      verifyCaptcha(
        challenge.token,
        extractCaptchaText(challenge.svg),
        CLIENT_ID,
      ),
    ).resolves.toEqual({ ok: false, reason: 'too_many_attempts' });
  });

  it('accepts the right answer once and rejects replay', async () => {
    const challenge = await generateCaptcha(CLIENT_ID);
    const answer = extractCaptchaText(challenge.svg);

    await expect(
      verifyCaptcha(challenge.token, answer, CLIENT_ID),
    ).resolves.toEqual({
      ok: true,
    });
    await expect(
      verifyCaptcha(challenge.token, answer, CLIENT_ID),
    ).resolves.toEqual({
      ok: false,
      reason: 'expired_or_consumed',
    });
  });
});
