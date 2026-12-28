import {
  nativeChatQuestions,
  formatChatQuestions,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
import { logger } from '#infrastructure/logger';
import { transaction } from '#infrastructure/transaction';
import {
  storeMessage,
  touchChatSession,
} from '#infrastructure/repositories/chat-repository';
import { settleTurnCharge } from '#infrastructure/repositories/model-billing-repository';
import {
  incrementDailyTokens,
  incrementDailyMessageCount,
} from '#infrastructure/daily-usage';
import { resolveMessageVisualizations } from '#modules/chat/conversation-visualization-service';
import {
  publishAiChatStreamEvent,
  streamEventFromResponsePayload,
} from '#runtime/ai-chat-stream';
import { waiveFailedModelCharge } from '#runtime/token-usage';
import type { SharedTurn } from './queue.js';

export async function deliverTurn(row: SharedTurn) {
  const { result: payload, session_id: sessionId, request_id: requestId } = row;
  if (!payload?.text) throw new Error('Missing turn result');
  const text = payload.text.trim();
  const metadata = payload.metadata as
    { questions?: unknown; question_format?: string } | undefined;
  const native = nativeChatQuestions(metadata?.questions);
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
 ) s ORDER BY step_no`,
    [requestId, row.execution_epoch],
  );
  const finalMetadata: Record<string, unknown> = {
    ...(payload.metadata as object),
    kind: payload.status === 'success' ? 'final' : 'error',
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
  const waived = waiveFailedModelCharge(payload);
  const delivered = await transaction(async (db) => {
    const {
      rows: [source],
    } = await db.query(
      `SELECT t.owner_user_id, t.user_message_id, u.deleted_at IS NOT NULL AS removed
      FROM turns t JOIN messages u ON u.id=t.user_message_id
      WHERE t.request_id=$1 AND t.execution_id=$2 AND t.execution_epoch=$3 AND t.state='result_ready'
        AND t.result=$4::jsonb AND t.session_id=$5 AND t.owner_user_id=$6 FOR UPDATE OF t`,
      [
        requestId,
        row.execution_id,
        row.execution_epoch,
        payload,
        sessionId,
        row.owner_user_id,
      ],
    );
    if (!source) return false;
    const user = source.owner_user_id;
    const finalId =
      source.user_message_id +
      (payload.status === 'success' ? '_reply' : '_error');
    const input = payload.usage?.promptTokens ?? 0,
      output = payload.usage?.completionTokens ?? 0;
    const charge = await db.query(
      `UPDATE turn_charges SET input_tokens=$2,output_tokens=$3,waived=$4,
       received_at=clock_timestamp(),updated_at=clock_timestamp() WHERE request_id=$1 AND charge_state='pending'
       AND received_at IS NULL AND wallet_id=(SELECT id FROM wallets WHERE user_id=$5)`,
      [requestId, input, output, waived, user],
    );
    if (!charge.rowCount) throw new Error('本轮费用凭据缺失');
    await storeMessage(
      {
        id: finalId,
        user_id: user,
        session_id: sessionId,
        role: 'assistant',
        content: text,
        timestamp: payload.timestamp ?? new Date().toISOString(),
        metadata: finalMetadata,
        artifacts: await resolveMessageVisualizations(
          user,
          sessionId,
          text,
          db,
        ),
      },
      db,
    );
    if (source.removed)
      await db.query('UPDATE messages SET deleted_at=now() WHERE id=$1', [
        finalId,
      ]);
    else if (questions)
      await db.query(
        `INSERT INTO turn_questions(request_id,items,expires_at)
      VALUES($1,$2,$3)`,
        [
          requestId,
          JSON.stringify(questions),
          finalMetadata.question_expires_at,
        ],
      );
    await db.query(
      `INSERT INTO turn_logs(id,request_id,user_id,usage,model,provider,tool_call_count,charge_waived)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        'log-' + requestId,
        requestId,
        user,
        payload.usage,
        payload.model,
        payload.provider,
        steps.filter((x) => x.event.tool_name !== 'consider_answer').length,
        waived,
      ],
    );
    const date = new Date().toISOString().slice(0, 10);
    if (input + output > 0)
      await incrementDailyTokens(user, date, input, output, input + output, db);
    if (payload.status === 'success')
      await incrementDailyMessageCount(user, date, db);
    await db.query(
      `UPDATE turns SET state='completed',final_message_id=$2,delivered_at=clock_timestamp(),lease_owner=NULL,
      lease_until=NULL,updated_at=clock_timestamp(),result=NULL WHERE request_id=$1`,
      [requestId, finalId],
    );
    await touchChatSession(sessionId, db);
    return !source.removed;
  });
  try {
    const bill = await settleTurnCharge(requestId);
    if (bill)
      Object.assign(finalMetadata, {
        billing_status: waived ? 'waived' : 'settled',
        actual_charge_coins: bill.actualChargeCoins,
        raw_charge_coins: bill.rawChargeCoins,
      });
  } catch (error) {
    logger.warn(
      { requestId, code: (error as { code?: string }).code },
      '回复已保存，等待补结算',
    );
  }
  if (!delivered) return;
  const event = streamEventFromResponsePayload({
    payload,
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
