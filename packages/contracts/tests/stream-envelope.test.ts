import { describe, expect, it, vi } from 'vitest';
import {
  deriveStreamEnvelopeKey,
  InvalidStreamEnvelopeError,
  openStreamEnvelope,
  sealStreamEnvelope,
} from '../src/stream-envelope/index.js';

const key = deriveStreamEnvelopeKey('synthetic-root-secret', 'web:user-1');
const channel = 'ipc:web:user-1:inbox';
const raw = JSON.stringify({
  requestId: 'request-1',
  accountId: 'web:user-1',
  apiKey: 'synthetic-provider-secret',
});

describe('authenticated runtime transport', () => {
  it('keeps credentials opaque in Redis while retaining an event identity for retries', () => {
    const wire = sealStreamEnvelope(raw, channel, key);
    expect(wire).not.toContain('synthetic-provider-secret');
    const decoded = JSON.parse(openStreamEnvelope(wire, channel, key));
    expect(decoded).toMatchObject(JSON.parse(raw));
    expect(decoded.eventId).toEqual(expect.any(String));
    expect(openStreamEnvelope(wire, channel, key)).toBe(
      openStreamEnvelope(wire, channel, key),
    );
  });

  it('rejects another account key and copying an inbox envelope into an outbox', () => {
    const wire = sealStreamEnvelope(raw, channel, key);
    expect(() =>
      openStreamEnvelope(
        wire,
        channel,
        deriveStreamEnvelopeKey('synthetic-root-secret', 'web:user-2'),
      ),
    ).toThrow(InvalidStreamEnvelopeError);
    expect(() =>
      openStreamEnvelope(wire, 'ipc:web:user-1:outbox', key),
    ).toThrow(InvalidStreamEnvelopeError);
  });

  it('rejects plaintext and tampered authentication metadata', () => {
    expect(() => openStreamEnvelope(raw, channel, key)).toThrow(
      InvalidStreamEnvelopeError,
    );
    const envelope = JSON.parse(sealStreamEnvelope(raw, channel, key));
    envelope.expiresAt -= 1;
    expect(() =>
      openStreamEnvelope(JSON.stringify(envelope), channel, key),
    ).toThrow(InvalidStreamEnvelopeError);
    expect(() =>
      openStreamEnvelope(
        JSON.stringify({ ...envelope, tag: 'a'.repeat(22) }),
        channel,
        key,
      ),
    ).toThrow(InvalidStreamEnvelopeError);
  });

  it('rejects expired work while allowing authenticated retirement of its transport copy', () => {
    vi.useFakeTimers();
    try {
      const wire = sealStreamEnvelope(raw, channel, key, 1000);
      vi.advanceTimersByTime(1001);
      expect(() => openStreamEnvelope(wire, channel, key)).toThrow(
        InvalidStreamEnvelopeError,
      );
      expect(
        JSON.parse(openStreamEnvelope(wire, channel, key, true)),
      ).toMatchObject(JSON.parse(raw));
    } finally {
      vi.useRealTimers();
    }
  });
});
