import type { MessageDto } from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
/** Materialize the live state on the owner's response, never mutate the original message. */
export async function projectQuestionStatus(
  session: string,
  messages: MessageDto[],
) {
  const cards = messages.filter(
    (m) => m.is_bot_message && m.metadata?.question_id,
  );
  if (!cards.length) return;
  const { rows } = await getDbPool().query<{
    request_id: string;
    message_id: string;
    expires_at: Date | null;
    state: 'open' | 'expired' | 'answered';
  }>(
    `SELECT q.request_id,q.message_id,q.expires_at,CASE WHEN q.answered_by IS NOT NULL THEN 'answered'
 WHEN q.expires_at<=now() OR EXISTS(SELECT FROM agent_requests b WHERE b.session_id=q.session_id AND b.created_at>a.created_at) THEN 'expired' ELSE 'open' END state
 FROM turn_questions q JOIN agent_requests a ON a.request_id=q.request_id AND a.session_id=q.session_id
 WHERE q.session_id=$1 AND q.request_id=ANY($2::text[])`,
    [session, cards.map((m) => m.metadata!.question_id)],
  );
  const byId = new Map(rows.map((row) => [row.request_id, row]));
  for (const card of cards) {
    const source = byId.get(card.metadata!.question_id!);
    const current = source?.message_id === card.id ? source : undefined;
    card.metadata = {
      ...card.metadata,
      question_state: current?.state ?? 'expired',
      question_expires_at: current?.expires_at?.toISOString(),
    };
  }
}
