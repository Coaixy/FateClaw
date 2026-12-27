import { ALERT_WEBHOOK_URL } from './config.js';
import { logger } from './logger.js';

const ALERT_MIN_INTERVAL_MS = 5 * 60 * 1000;
const ALERT_REQUEST_TIMEOUT_MS = 5_000;

const lastSentAtByKind = new Map<string, number>();

export interface OpsAlertInput {
  kind: string;
  title: string;
  detail?: string;
  context?: Record<string, unknown>;
}

export async function sendOpsAlert(input: OpsAlertInput): Promise<void> {
  logger.error(
    { opsAlert: input.kind, ...input.context },
    `[运维告警] ${input.title}${input.detail ? `：${input.detail}` : ''}`,
  );

  if (!ALERT_WEBHOOK_URL) return;

  const now = Date.now();
  const lastSentAt = lastSentAtByKind.get(input.kind) ?? 0;
  if (now - lastSentAt < ALERT_MIN_INTERVAL_MS) {
    return;
  }
  lastSentAtByKind.set(input.kind, now);

  try {
    const controller = new AbortController();
    const timeoutTimer = setTimeout(
      () => controller.abort(),
      ALERT_REQUEST_TIMEOUT_MS,
    );
    timeoutTimer.unref?.();
    await fetch(ALERT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        source: 'fateclaw-api',
        kind: input.kind,
        title: input.title,
        detail: input.detail,
        context: input.context,
        timestamp: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
    clearTimeout(timeoutTimer);
  } catch (err) {
    logger.warn({ err, kind: input.kind }, '运维告警 webhook 投递失败');
  }
}
