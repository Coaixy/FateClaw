import {
  nativeChatQuestions,
  formatChatQuestions,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { logger } from '#infrastructure/logger';
import { recoverStalePendingReservation } from '#modules/billing/plans';
import { persistAiChatFinalResult } from '#runtime/ai-chat-result-delivery';
import {
  publishAiChatStreamEvent,
  streamEventFromResponsePayload,
} from '#runtime/ai-chat-stream';
import { waiveFailedModelCharge } from '#runtime/token-usage';
import type { SharedTurn } from './queue.js';

export async function deliverTurn(row: SharedTurn) {
  const {
    result: payload,
    session_id: sessionId,
    account_id: accountId,
    request_id: requestId,
  } = row;
  if (!payload?.text) throw new Error('Missing turn result');
  const text = payload.text.trim();
  const metadata = payload.metadata as
    { questions?: unknown; question_format?: string } | undefined;
  const native = nativeChatQuestions(metadata?.questions);
  // Text that happens to look like a form must remain a normal reply.
  const questions =
    payload.status === 'success' &&
    metadata?.question_format === 'native' &&
    native &&
    formatChatQuestions(native) === text
      ? native
      : undefined;
  const { rows: steps } = await getDbPool().query(
    `SELECT event FROM (
   SELECT DISTINCT ON (event->>'tool_call_id') event, step_no FROM turn_steps
   WHERE request_id=$1 AND execution_epoch=$2 ORDER BY event->>'tool_call_id',step_no DESC
 ) s ORDER BY step_no LIMIT 20`,
    [requestId, row.execution_epoch],
  );
  const finalMetadata: Record<string, unknown> = {
    ...(payload.metadata as object),
    kind: 'final',
    turn_complete: true,
    request_id: requestId,
    questions,
    ...(questions
      ? {
          question_id: requestId,
          question_state: 'open',
          question_expires_at: new Date(
            Date.now() + 24 * 3600000,
          ).toISOString(),
        }
      : {}),
    ...(steps.length ? { steps: steps.map((x) => x.event) } : {}),
    usage: payload.usage,
  };
  const finalId = await persistAiChatFinalResult({
    shared: true,
    requestId,
    accountId,
    payload,
    responseText: text,
    assistantMessages: [text],
    finalMetadata,
    synthetic: false,
  });
  if (!finalId) throw new Error('Missing final message');
  const waived = waiveFailedModelCharge(payload);
  try {
    const bill = await recoverStalePendingReservation({
      requestId,
      promptTokens: waived ? 0 : (payload.usage?.promptTokens ?? 0),
      completionTokens: waived ? 0 : (payload.usage?.completionTokens ?? 0),
    });
    if (bill)
      Object.assign(finalMetadata, {
        billing_status: waived ? 'waived' : 'settled',
        actual_charge_coins: bill.actualChargeCoins,
        raw_charge_coins: bill.rawChargeCoins,
      });
    else {
      const {
        rows: [saved],
      } = await getDbPool().query(
        'SELECT metadata FROM messages WHERE account_id=$1 AND id=$2',
        [accountId, finalId],
      );
      if (saved?.metadata) Object.assign(finalMetadata, saved.metadata);
    }
  } catch (error) {
    logger.warn(
      { requestId, code: (error as { code?: string }).code },
      '回复已保存，等待补结算',
    );
  }
  const event = streamEventFromResponsePayload({
    payload,
    accountId,
    sessionId,
    text,
    metadata: finalMetadata,
  });
  await publishAiChatStreamEvent({
    sessionId,
    event: {
      ...event,
      eventId: requestId + ':final',
      epoch: row.execution_epoch,
      sequence: 2147483647,
    },
  }).catch(() => logger.warn({ requestId }, '最终消息已保存，等待页面同步'));
}
