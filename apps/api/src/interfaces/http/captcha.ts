import crypto from 'node:crypto';

import { JWT_SECRET } from '#infrastructure/config';
import { getRedis } from '#infrastructure/redis';

const CAPTCHA_TTL_MS = 2 * 60 * 1000;
const CAPTCHA_TTL_SECONDS = CAPTCHA_TTL_MS / 1000;
const MAX_ATTEMPTS = 3;
const NONCE_BYTES = 16;
const CHALLENGE_ID_BYTES = 16;
const CHARSET = 'abcdefghjkmnpqrstuvwxyz23456789';
const TEXT_LENGTH = 5;
const SVG_WIDTH = 140;
const SVG_HEIGHT = 48;

interface CaptchaState {
  h: string;
  n: string;
  e: number;
  ip: string;
}

function base64UrlEncode(buf: Buffer | string): string {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, 'utf8');
  return b
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const CAPTCHA_HMAC_KEY = crypto
  .createHmac('sha256', JWT_SECRET)
  .update('captcha:v1')
  .digest();

function hmac(data: string): Buffer {
  return crypto.createHmac('sha256', CAPTCHA_HMAC_KEY).update(data).digest();
}

function challengeKey(challengeId: string): string {
  return `captcha:challenge:${challengeId}`;
}

function attemptsKey(challengeId: string): string {
  return `captcha:challenge:${challengeId}:attempts`;
}

function usedKey(challengeId: string): string {
  return `captcha:challenge:${challengeId}:used`;
}

function signToken(challengeId: string): string {
  const sig = base64UrlEncode(hmac(challengeId));
  return `${challengeId}.${sig}`;
}

function verifyToken(token: string): string | null {
  const dot = token.indexOf('.');
  if (dot < 0) return null;

  const challengeId = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);
  if (!/^[0-9a-f]{32}$/.test(challengeId)) return null;

  const expected = base64UrlEncode(hmac(challengeId));
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  if (!crypto.timingSafeEqual(a, b)) return null;

  return challengeId;
}

async function readCaptchaState(
  challengeId: string,
): Promise<CaptchaState | null> {
  const raw = await getRedis().get(challengeKey(challengeId));
  if (!raw) return null;

  try {
    const obj = JSON.parse(raw) as CaptchaState;
    if (
      typeof obj.h !== 'string' ||
      typeof obj.n !== 'string' ||
      typeof obj.e !== 'number' ||
      typeof obj.ip !== 'string'
    ) {
      return null;
    }
    return obj;
  } catch {
    return null;
  }
}

async function consumeCaptchaChallenge(
  challengeId: string,
  expiresAt: number,
): Promise<boolean> {
  const ttlSec = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
  const result = await getRedis().set(
    usedKey(challengeId),
    '1',
    'EX',
    ttlSec,
    'NX',
  );
  if (result !== 'OK') return false;

  await getRedis().del(challengeKey(challengeId), attemptsKey(challengeId));
  return true;
}

function randInt(min: number, max: number): number {
  return crypto.randomInt(min, max + 1);
}

function randColor(): string {
  const h = randInt(0, 360);
  const s = randInt(50, 80);
  const l = randInt(55, 72);
  return `hsl(${h}, ${s}%, ${l}%)`;
}

function renderCaptchaSvg(text: string): string {
  const parts: string[] = [];

  parts.push(
    `<rect width="${SVG_WIDTH}" height="${SVG_HEIGHT}" fill="transparent"/>`,
  );

  for (let i = 0; i < 25; i++) {
    const cx = randInt(0, SVG_WIDTH);
    const cy = randInt(0, SVG_HEIGHT);
    const r = randInt(1, 2);
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${randColor()}" opacity="0.6"/>`,
    );
  }

  const lineCount = randInt(2, 3);
  for (let i = 0; i < lineCount; i++) {
    const x1 = randInt(0, SVG_WIDTH / 4);
    const y1 = randInt(0, SVG_HEIGHT);
    const cx1 = randInt(SVG_WIDTH / 4, (SVG_WIDTH * 3) / 4);
    const cy1 = randInt(0, SVG_HEIGHT);
    const cx2 = randInt(SVG_WIDTH / 4, (SVG_WIDTH * 3) / 4);
    const cy2 = randInt(0, SVG_HEIGHT);
    const x2 = randInt((SVG_WIDTH * 3) / 4, SVG_WIDTH);
    const y2 = randInt(0, SVG_HEIGHT);
    parts.push(
      `<path d="M${x1},${y1} C${cx1},${cy1} ${cx2},${cy2} ${x2},${y2}" stroke="${randColor()}" stroke-width="1.3" fill="none" opacity="0.55"/>`,
    );
  }

  const slotWidth = SVG_WIDTH / (text.length + 1);
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const cx = slotWidth * (i + 1);
    const cy = SVG_HEIGHT / 2 + randInt(-4, 4) + 10;
    const rotate = randInt(-25, 25);
    const size = randInt(28, 34);
    parts.push(
      `<text x="${cx}" y="${cy}" font-family="monospace" font-size="${size}" font-weight="700" fill="${randColor()}" text-anchor="middle" transform="rotate(${rotate} ${cx} ${cy - 10})">${ch}</text>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SVG_WIDTH}" height="${SVG_HEIGHT}" viewBox="0 0 ${SVG_WIDTH} ${SVG_HEIGHT}">${parts.join('')}</svg>`;
}

function normalizeAnswer(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, '');
}

function hashAnswer(normalized: string, nonce: string): string {
  return crypto
    .createHash('sha256')
    .update(`${normalized}|${nonce}`)
    .digest('hex');
}

function ipFingerprint(clientIp: string): string {
  return crypto
    .createHash('sha256')
    .update(clientIp)
    .digest('hex')
    .slice(0, 16);
}

export async function generateCaptcha(clientIp: string): Promise<{
  token: string;
  svg: string;
}> {
  let text = '';
  for (let i = 0; i < TEXT_LENGTH; i++) {
    text += CHARSET[randInt(0, CHARSET.length - 1)];
  }

  const challengeId = crypto.randomBytes(CHALLENGE_ID_BYTES).toString('hex');
  const nonce = crypto.randomBytes(NONCE_BYTES).toString('hex');
  const normalized = normalizeAnswer(text);

  const state: CaptchaState = {
    h: hashAnswer(normalized, nonce),
    n: nonce,
    e: Date.now() + CAPTCHA_TTL_MS,
    ip: ipFingerprint(clientIp),
  };

  await getRedis().set(
    challengeKey(challengeId),
    JSON.stringify(state),
    'EX',
    CAPTCHA_TTL_SECONDS,
  );
  await getRedis().set(
    attemptsKey(challengeId),
    '0',
    'EX',
    CAPTCHA_TTL_SECONDS,
  );

  return {
    token: signToken(challengeId),
    svg: renderCaptchaSvg(text),
  };
}

export async function verifyCaptcha(
  token: string,
  answer: string,
  clientIp: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const challengeId = verifyToken(token);
  if (!challengeId) return { ok: false, reason: 'bad_token' };

  const state = await readCaptchaState(challengeId);
  if (!state) return { ok: false, reason: 'expired_or_consumed' };

  if (state.e <= Date.now()) return { ok: false, reason: 'expired' };

  if (state.ip !== ipFingerprint(clientIp)) {
    return { ok: false, reason: 'ip_mismatch' };
  }

  const attempts = await getRedis().incr(attemptsKey(challengeId));
  if (attempts === 1) {
    await getRedis().expire(attemptsKey(challengeId), CAPTCHA_TTL_SECONDS);
  }
  if (attempts > MAX_ATTEMPTS) {
    return { ok: false, reason: 'too_many_attempts' };
  }

  const expectedHash = hashAnswer(normalizeAnswer(answer), state.n);
  if (state.h !== expectedHash) {
    return { ok: false, reason: 'wrong_answer' };
  }

  const consumed = await consumeCaptchaChallenge(challengeId, state.e);
  if (!consumed) return { ok: false, reason: 'replay' };
  return { ok: true };
}
