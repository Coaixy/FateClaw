import {
  deriveStreamEnvelopeKey,
  openStreamEnvelope,
  sealStreamEnvelope,
} from '@fateclaw/contracts/stream-envelope';
import { JWT_SECRET } from '#infrastructure/config';

export function streamEnvelopeKey(sessionId: string): string {
  return deriveStreamEnvelopeKey(JWT_SECRET, `session:${sessionId}`);
}

export function encodeStreamEnvelope(
  sessionId: string,
  channel: string,
  raw: string,
  lifetimeMs?: number,
): string {
  return sealStreamEnvelope(
    raw,
    channel,
    streamEnvelopeKey(sessionId),
    lifetimeMs,
  );
}

export function decodeStreamEnvelope(
  sessionId: string,
  channel: string,
  raw: string,
  allowExpired = false,
): string {
  return openStreamEnvelope(
    raw,
    channel,
    streamEnvelopeKey(sessionId),
    allowExpired,
  );
}

export function encodeStreamTicket(
  purpose: string,
  channel: string,
  raw: string,
  lifetimeMs: number,
): string {
  return sealStreamEnvelope(
    raw,
    channel,
    deriveStreamEnvelopeKey(JWT_SECRET, `control:${purpose}`),
    lifetimeMs,
  );
}

export function decodeStreamTicket(
  purpose: string,
  channel: string,
  raw: string,
): string {
  return openStreamEnvelope(
    raw,
    channel,
    deriveStreamEnvelopeKey(JWT_SECRET, `control:${purpose}`),
  );
}
