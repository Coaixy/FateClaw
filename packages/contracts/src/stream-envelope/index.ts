import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  randomUUID,
} from 'node:crypto';

export class InvalidStreamEnvelopeError extends Error {
  constructor() {
    super('Invalid or expired stream envelope');
  }
}

export function deriveStreamEnvelopeKey(
  root: string,
  sessionId: string,
): string {
  return Buffer.from(
    hkdfSync('sha256', root, 'fateclaw/stream-envelope/v1', sessionId, 32),
  ).toString('hex');
}

function keyBytes(key: string): Buffer {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new InvalidStreamEnvelopeError();
  return Buffer.from(key, 'hex');
}

export function sealStreamEnvelope(
  raw: string,
  channel: string,
  key: string,
  lifetimeMs = 86_400_000,
): string {
  const payload = JSON.parse(raw);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload))
    throw new InvalidStreamEnvelopeError();
  const expiresAt = Date.now() + Math.min(86_400_000, Math.max(1, lifetimeMs));
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  cipher.setAAD(Buffer.from(JSON.stringify([1, channel, expiresAt])));
  const data = Buffer.concat([
    cipher.update(
      JSON.stringify({ ...payload, eventId: payload.eventId ?? randomUUID() }),
      'utf8',
    ),
    cipher.final(),
  ]);
  return JSON.stringify({
    version: 1,
    expiresAt,
    iv: iv.toString('base64url'),
    data: data.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
  });
}

export function openStreamEnvelope(
  raw: string,
  channel: string,
  key: string,
  allowExpired = false,
): string {
  try {
    const envelope = JSON.parse(raw);
    if (
      !envelope ||
      envelope.version !== 1 ||
      !Number.isSafeInteger(envelope.expiresAt) ||
      (!allowExpired && envelope.expiresAt <= Date.now()) ||
      envelope.expiresAt > Date.now() + 86_400_000 ||
      typeof envelope.iv !== 'string' ||
      typeof envelope.data !== 'string' ||
      typeof envelope.tag !== 'string'
    )
      throw new InvalidStreamEnvelopeError();
    const iv = Buffer.from(envelope.iv, 'base64url');
    const tag = Buffer.from(envelope.tag, 'base64url');
    if (iv.length !== 12 || tag.length !== 16)
      throw new InvalidStreamEnvelopeError();
    const decipher = createDecipheriv('aes-256-gcm', keyBytes(key), iv, {
      authTagLength: 16,
    });
    decipher.setAAD(
      Buffer.from(JSON.stringify([1, channel, envelope.expiresAt])),
    );
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.data, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new InvalidStreamEnvelopeError();
  }
}
