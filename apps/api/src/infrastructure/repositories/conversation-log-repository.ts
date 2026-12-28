import {
  hasToolMarkup,
  TOOL_MARKUP_PATTERN,
  type AdminConversationLogDto,
} from '@fateclaw/contracts/chat';
import { getDbPool } from '#infrastructure/db-pool';
export type ConversationLogSummaryRow = AdminConversationLogDto;
export async function getConversationLogSummaries(
  userId?: string,
  limit: number = 20,
  before?: string,
  filters: {
    q?: string;
    logId?: string;
    requestId?: string;
    source?: 'tools' | 'text' | 'waived';
    result?: 'success' | 'interrupted' | 'user_stop' | 'failed';
    charge?: 'charged' | 'pending' | 'review';
    chart?: string;
    minMs?: number;
    since?: string;
    offset?: number;
  } = {},
): Promise<ConversationLogSummaryRow[]> {
  const conditions = ['($1::text IS NULL OR user_id = $1)'];
  const params: unknown[] = [userId ?? null, limit];
  if (filters.logId) conditions.push(`id = $${params.push(filters.logId)}`);
  if (filters.requestId)
    conditions.push(`request_id = $${params.push(filters.requestId)}`);
  if (filters.q) {
    params.push(filters.q);
    const param = '$' + params.length;
    conditions.push(
      `(strpos(lower(user_id),lower(${param}))>0 OR strpos(lower(request_id),lower(${param}))>0 OR strpos(lower(model),lower(${param}))>0 OR strpos(lower(provider),lower(${param}))>0
       OR EXISTS(SELECT FROM model_calls pu JOIN model_nodes m ON m.id=pu.model_id
          WHERE pu.request_id=turn_logs.request_id AND strpos(lower(m.display_name),lower(${param}))>0))`,
    );
  }
  if (filters.since) {
    params.push(filters.since);
    conditions.push(`created_at >= $${params.length}`);
  }
  const tools = `(tool_call_count > 0 OR EXISTS(SELECT 1 FROM turn_steps t WHERE t.request_id=turn_logs.request_id AND t.event->>'tool_name'<>'consider_answer'))`;
  if (filters.source === 'tools') conditions.push(tools);
  if (filters.source === 'text') conditions.push('NOT ' + tools);
  const rules: string[] = [];
  const invalidText = `f.content ~* $${params.push(TOOL_MARKUP_PATTERN)}`;
  if (filters.result === 'failed' || filters.result === 'success') {
    const malformed = `(a.outcome='success' AND EXISTS (
      SELECT FROM messages f JOIN chat_sessions s ON s.id=f.session_id AND s.deleted_at IS NULL
      WHERE f.id=a.final_message_id AND f.role='assistant' AND f.deleted_at IS NULL AND f.metadata->>'kind'='final'
        AND ${invalidText}
    ))`;
    rules.push(
      filters.result === 'failed'
        ? `(a.outcome NOT IN ('success','user_stop','interrupted') OR ${malformed})`
        : `(a.outcome='success' AND ${malformed} IS NOT TRUE)`,
    );
  } else if (filters.result)
    rules.push(`a.outcome=$${params.push(filters.result)}`);
  if (filters.chart)
    rules.push(`a.decision->>'chart'=$${params.push(filters.chart)}`);
  if (filters.minMs)
    rules.push(
      `(a.metrics->>'durationMs')::float8>=$${params.push(filters.minMs)}`,
    );
  if (rules.length)
    conditions.push(
      `EXISTS(SELECT FROM turns a WHERE a.request_id=turn_logs.request_id AND a.owner_user_id=turn_logs.user_id AND ${rules.join(' AND ')})`,
    );
  if (filters.charge === 'review')
    conditions.push(
      'EXISTS(SELECT FROM model_calls p WHERE p.request_id=turn_logs.request_id AND NOT p.usage_known)',
    );
  else if (filters.charge)
    conditions.push(
      `EXISTS(SELECT FROM turn_charges b WHERE b.request_id=turn_logs.request_id AND b.charge_state=$${params.push(filters.charge)})`,
    );
  if (filters.source === 'waived') conditions.push('charge_waived');

  if (before) {
    params.push(before);
    conditions.push(`created_at < $${params.length}`);
  }

  const offset = filters.offset ? `OFFSET $${params.push(filters.offset)}` : '';
  const { rows } = await getDbPool().query(
    `WITH page AS (
       SELECT id, user_id, request_id, usage, model, provider, created_at,
              tool_call_count AS tools_count, charge_waived
       FROM turn_logs
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC LIMIT $2 ${offset}
     )
     SELECT l.*, s.id AS session_id, right(u.phone,4) AS phone_suffix,
       left(q.content,96) AS question, left(f.content,240) AS reply,
       CASE WHEN r.outcome='success'
         THEN ${invalidText} ELSE false END AS invalid_reply,
       coalesce((SELECT count(distinct event->>'tool_call_id')::int FROM turn_steps t WHERE t.request_id=l.request_id
         AND t.event->>'tool_name'<>'consider_answer' HAVING count(*)>0),l.tools_count) AS tool_call_count,
       r.decision->>'chart' AS chart, r.outcome AS reason,
       (SELECT count(*)::int FROM turn_actions c WHERE c.request_id=l.request_id AND c.kind='chart') AS boards,
       (SELECT count(*)::int FROM skill_reads z WHERE z.request_id=l.request_id) AS reads,
       ARRAY(SELECT DISTINCT name FROM skill_reads z WHERE z.request_id=l.request_id) AS techniques,
       CASE WHEN jsonb_typeof(f.metadata->'questions')='array' THEN jsonb_array_length(f.metadata->'questions') ELSE 0 END AS questions,
       (r.metrics->>'queueMs')::int AS queue_ms, (r.metrics->>'firstAnswerMs')::int AS first_answer_ms,
       coalesce((SELECT jsonb_agg(jsonb_build_object('node',coalesce(m.display_name,p.model_id),'status',p.attempt_status,
         'known',p.usage_known,'failure',p.failure_code,'firstMs',p.first_content_ms,'durationMs',floor(extract(epoch FROM(p.finished_at-p.created_at))*1000),
         'tokens',p.input_tokens+p.output_tokens) ORDER BY p.created_at) FROM model_calls p
         LEFT JOIN model_nodes m ON m.id=p.model_id WHERE p.request_id=l.request_id),'[]') AS attempts,
       CASE WHEN r.outcome IN ('interrupted','user_stop') THEN 'interrupted' WHEN f.metadata->>'kind'='error' THEN 'failed'
            WHEN f.metadata->>'kind'='final' AND r.delivered_at IS NOT NULL THEN 'answered'
            WHEN r.cancel_requested_at IS NOT NULL THEN 'interrupted'
            WHEN r.delivered_at IS NULL THEN 'undelivered'
            ELSE 'unknown' END AS outcome,
       CASE WHEN jsonb_typeof(f.metadata->'duration_ms')='number'
            THEN (f.metadata->>'duration_ms')::float8 END AS duration_ms,
       b.charge_state, CASE WHEN b.charge_state='charged' THEN b.actual_charge_coins::float8
            WHEN b.request_id IS NULL AND jsonb_typeof(f.metadata->'actual_charge_coins')='number'
            THEN (f.metadata->>'actual_charge_coins')::float8 END AS charged_coins
     FROM page l
     LEFT JOIN turns r ON r.request_id=l.request_id AND r.owner_user_id=l.user_id
     LEFT JOIN users u ON u.id=r.owner_user_id
     LEFT JOIN chat_sessions s ON s.id=r.session_id AND s.user_id=l.user_id AND s.deleted_at IS NULL
     LEFT JOIN messages q ON q.id=r.user_message_id AND q.user_id=l.user_id
       AND q.session_id=s.id AND q.role='user' AND q.deleted_at IS NULL
     LEFT JOIN messages f ON f.id=r.final_message_id AND f.user_id=l.user_id
       AND f.session_id=s.id AND f.role='assistant' AND f.deleted_at IS NULL
       AND f.metadata->>'kind' IN ('final','error')
     LEFT JOIN turn_charges b ON b.request_id=l.request_id
     ORDER BY l.created_at DESC,l.id DESC`,
    params,
  );
  type Summary = ConversationLogSummaryRow & { invalid_reply?: boolean };
  return (rows as Summary[]).map(({ invalid_reply, ...row }) =>
    invalid_reply || (row.reply && hasToolMarkup(row.reply))
      ? {
          ...row,
          reply: '回复格式异常，未交付有效内容。',
          reason: 'invalid_output',
          outcome: 'failed' as const,
        }
      : row,
  );
}

export async function deleteTurnLogsForUser(userId: string) {
  return (
    (
      await getDbPool().query('DELETE FROM turn_logs WHERE user_id=$1', [
        userId,
      ])
    ).rowCount ?? 0
  );
}
