import { hasToolMarkup, TOOL_MARKUP_PATTERN } from '@fateclaw/contracts/chat';
import type pg from 'pg';
import { getDbPool } from '#infrastructure/db-pool';
import { isPiSessionFrame } from '@fateclaw/contracts/agent/session';
import {
  getPiSessionSnapshot,
  storePiSessionFrame,
} from './pi-session-frames-repository.js';

export interface ConversationLogRow {
  id: string;
  account_id: string;
  request_id: string;
  transcript: unknown[];
  usage: unknown;
  charge_waived: boolean;
  model: string | null;
  provider: string | null;
  trace_events: unknown[] | null;
  agent_graph: unknown | null;
  agent_graph_summary: unknown | null;
  capability_ledger: unknown | null;
  created_at: string;
}

export type ConversationLogSummaryRow =
  import('@fateclaw/contracts/chat').AdminConversationLogDto;

// Older workers may still send full diagnostics. Persist only the completion
// marker used by query-process and the reference needed to restore a session.
function buildTraceEventsForStorage(log: {
  requestId: string;
  traceEvents?: unknown[];
  piSession?: unknown;
}): unknown[] {
  const kept: unknown[] = [];
  const events = log.traceEvents ?? [];
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (
      event &&
      typeof event === 'object' &&
      'type' in event &&
      event.type === 'pi_turn_end' &&
      'timestamp' in event &&
      typeof event.timestamp === 'string' &&
      Number.isFinite(Date.parse(event.timestamp))
    ) {
      kept.push({ type: 'pi_turn_end', timestamp: event.timestamp });
      break;
    }
  }
  if (log.piSession)
    kept.push(
      isPiSessionFrame(log.piSession)
        ? { type: 'pi_session_frame', requestId: log.requestId }
        : {
            type: 'pi_session_snapshot',
            timestamp: new Date().toISOString(),
            session: log.piSession,
          },
    );
  return kept;
}

function countToolUseEvents(transcript: unknown[]): number {
  return transcript.reduce<number>((count, event) => {
    if (
      event &&
      typeof event === 'object' &&
      'type' in event &&
      (event as { type?: unknown }).type === 'tool_use'
    ) {
      return count + 1;
    }
    return count;
  }, 0);
}

export async function storeConversationLog(
  log: {
    id: string;
    accountId: string;
    requestId: string;
    sessionId?: string;
    transcript: unknown[];
    summaryOnly?: boolean;
    usage?: unknown;
    chargeWaived?: boolean;
    model?: string | null;
    provider?: string | null;
    traceEvents?: unknown[];
    piSession?: unknown;
    agentGraph?: unknown;
  },
  transaction?: pg.PoolClient,
): Promise<void> {
  const usesPiSession = Boolean(log.piSession);
  const agentGraph = usesPiSession ? undefined : log.agentGraph;
  const graphSummary =
    agentGraph &&
    typeof agentGraph === 'object' &&
    'summary' in (agentGraph as Record<string, unknown>)
      ? (agentGraph as Record<string, unknown>).summary
      : null;
  const transcript = usesPiSession ? [] : (log.transcript ?? []);
  const traceEvents = buildTraceEventsForStorage(log);
  const client = transaction ?? (await getDbPool().connect());
  try {
    if (!transaction) await client.query('BEGIN');
    if (isPiSessionFrame(log.piSession)) {
      if (!log.sessionId)
        throw new Error('Pi session frame is missing its session owner');
      await storePiSessionFrame(
        client,
        log.requestId,
        log.sessionId,
        log.accountId,
        log.piSession,
      );
    }
    await client.query(
      `INSERT INTO conversation_logs (
         id, account_id, request_id, usage, model, provider,
         transcript_event_count, tool_call_count, trace_event_count,
         agent_graph_summary, capability_ledger, charge_waived, created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
       ON CONFLICT (id) DO NOTHING`,
      [
        log.id,
        log.accountId,
        log.requestId,
        log.usage ? JSON.stringify(log.usage) : null,
        log.model ?? null,
        log.provider ?? null,
        log.transcript.length,
        countToolUseEvents(log.transcript),
        traceEvents.length,
        graphSummary ? JSON.stringify(graphSummary) : null,
        null,
        log.chargeWaived ?? false,
      ],
    );
    if (!log.summaryOnly)
      await client.query(
        `INSERT INTO conversation_log_payloads (log_id, transcript, trace_events, agent_graph)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (log_id) DO NOTHING`,
        [
          log.id,
          JSON.stringify(transcript),
          traceEvents.length > 0 ? JSON.stringify(traceEvents) : null,
          agentGraph ? JSON.stringify(agentGraph) : null,
        ],
      );
    if (!transaction) await client.query('COMMIT');
  } catch (err) {
    if (!transaction) await client.query('ROLLBACK');
    throw err;
  } finally {
    if (!transaction) client.release();
  }
}

/**
 * 列表场景下的轻量查询。仅用于 admin 面板 /api/admin/logs。
 */
export async function getConversationLogSummaries(
  accountId?: string,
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
  const conditions = ['($1::text IS NULL OR account_id = $1)'];
  const params: unknown[] = [accountId ?? null, limit];
  if (filters.logId) conditions.push(`id = $${params.push(filters.logId)}`);
  if (filters.requestId)
    conditions.push(`request_id = $${params.push(filters.requestId)}`);
  if (filters.q) {
    params.push(filters.q);
    const param = '$' + params.length;
    conditions.push(
      `(strpos(lower(account_id),lower(${param}))>0 OR strpos(lower(request_id),lower(${param}))>0 OR strpos(lower(model),lower(${param}))>0 OR strpos(lower(provider),lower(${param}))>0
       OR EXISTS(SELECT FROM provider_usage pu JOIN official_model_configs m ON m.id=pu.model_id
          WHERE pu.request_id=conversation_logs.request_id AND strpos(lower(m.display_name),lower(${param}))>0))`,
    );
  }
  if (filters.since) {
    params.push(filters.since);
    conditions.push(`created_at >= $${params.length}`);
  }
  const tools = `(tool_call_count > 0 OR EXISTS(SELECT 1 FROM turn_steps t WHERE t.request_id=conversation_logs.request_id AND t.event->>'tool_name'<>'consider_answer'))`;
  if (filters.source === 'tools') conditions.push(tools);
  if (filters.source === 'text') conditions.push('NOT ' + tools);
  const rules: string[] = [];
  const beforeValidation = `(SELECT id FROM agent_publications WHERE manifest->'template' < '8'::jsonb)`;
  const invalidText = `f.content ~* $${params.push(TOOL_MARKUP_PATTERN)}`;
  if (filters.result === 'failed' || filters.result === 'success') {
    // Older executors could deliver raw tool syntax as a successful reply.
    // Check only those publications, by the original delivery's message key,
    // before pagination. No old request or billing record is rewritten.
    const malformed = `(a.outcome='success' AND a.decision->>'publication' IN ${beforeValidation} AND EXISTS (
      SELECT FROM agent_result_deliveries d
      JOIN chat_sessions s ON s.id=a.session_id AND s.account_id=a.account_id AND s.deleted_at IS NULL
      JOIN messages f ON f.id=d.final_message_id AND f.account_id=d.account_id AND f.session_id=s.id
      WHERE d.request_id=a.request_id AND d.account_id=a.account_id AND d.delivered
        AND f.is_bot_message AND f.deleted_at IS NULL AND f.metadata->>'kind'='final'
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
      `EXISTS(SELECT FROM agent_requests a WHERE a.request_id=conversation_logs.request_id AND a.account_id=conversation_logs.account_id AND ${rules.join(' AND ')})`,
    );
  if (filters.charge === 'review')
    conditions.push(
      'EXISTS(SELECT FROM provider_usage p WHERE p.request_id=conversation_logs.request_id AND NOT p.usage_known)',
    );
  else if (filters.charge)
    conditions.push(
      `EXISTS(SELECT FROM billing_request_reservations b WHERE b.request_id=conversation_logs.request_id AND b.charge_state=$${params.push(filters.charge)})`,
    );
  if (filters.source === 'waived') conditions.push('charge_waived');

  if (before) {
    params.push(before);
    conditions.push(`created_at < $${params.length}`);
  }

  const offset = filters.offset ? `OFFSET $${params.push(filters.offset)}` : '';
  // Page by timestamp first. Only a legacy result filter requires a keyed
  // check before paging. Never return more than the short public preview.
  const { rows } = await getDbPool().query(
    `WITH page AS (
       SELECT id, account_id, request_id, usage, model, provider, created_at,
              tool_call_count AS legacy_tools, charge_waived
       FROM conversation_logs
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id DESC LIMIT $2 ${offset}
     )
     SELECT l.*, s.id AS session_id, right(u.phone,4) AS phone_suffix,
       left(q.content,96) AS question, left(f.content,240) AS reply,
       CASE WHEN r.outcome='success' AND r.decision->>'publication' IN ${beforeValidation}
         THEN ${invalidText} ELSE false END AS invalid_reply,
       coalesce((SELECT count(distinct event->>'tool_call_id')::int FROM turn_steps t WHERE t.request_id=l.request_id
         AND t.event->>'tool_name'<>'consider_answer' HAVING count(*)>0),l.legacy_tools) AS tool_call_count,
       r.decision->>'release' AS site_release,r.decision->>'publication' AS publication, r.decision->>'chart' AS chart, r.outcome AS reason,(r.decision->>'profile')::int AS profile_revision,
       (SELECT count(*)::int FROM conversation_actions c WHERE c.request_id=l.request_id AND c.kind='chart') AS boards,
       (SELECT count(*)::int FROM agent_skill_reads z WHERE z.request_id=l.request_id) AS reads,
       ARRAY(SELECT DISTINCT name FROM agent_skill_reads z WHERE z.request_id=l.request_id) AS techniques,
       CASE WHEN jsonb_typeof(f.metadata->'questions')='array' THEN jsonb_array_length(f.metadata->'questions') ELSE 0 END AS questions,
       (r.metrics->>'queueMs')::int AS queue_ms, (r.metrics->>'firstAnswerMs')::int AS first_answer_ms,
       coalesce((SELECT jsonb_agg(jsonb_build_object('node',coalesce(m.display_name,p.model_id),'status',p.attempt_status,
         'known',p.usage_known,'failure',p.failure_code,'firstMs',p.first_content_ms,'durationMs',floor(extract(epoch FROM(p.finished_at-p.created_at))*1000),
         'tokens',p.input_tokens+p.output_tokens) ORDER BY p.created_at) FROM provider_usage p
         LEFT JOIN official_model_configs m ON m.id=p.model_id WHERE p.request_id=l.request_id),'[]') AS attempts,
       CASE WHEN r.outcome IN ('interrupted','user_stop') THEN 'interrupted' WHEN f.metadata->>'kind'='error' THEN 'failed'
            WHEN f.metadata->>'kind'='final' AND d.delivered THEN 'answered'
            WHEN r.state='interrupted' OR r.cancel_requested_at IS NOT NULL THEN 'interrupted'
            WHEN d.delivered=false THEN 'undelivered'
            ELSE 'unknown' END AS outcome,
       CASE WHEN jsonb_typeof(f.metadata->'duration_ms')='number'
            THEN (f.metadata->>'duration_ms')::float8 END AS duration_ms,
       b.charge_state, CASE WHEN b.charge_state='charged' THEN b.actual_charge_coins::float8
            WHEN b.request_id IS NULL AND jsonb_typeof(f.metadata->'actual_charge_coins')='number'
            THEN (f.metadata->>'actual_charge_coins')::float8 END AS charged_coins
     FROM page l
     LEFT JOIN agent_requests r ON r.request_id=l.request_id AND r.account_id=l.account_id
     LEFT JOIN users u ON u.id=r.owner_user_id
     LEFT JOIN chat_sessions s ON s.id=r.session_id AND s.account_id=l.account_id AND s.deleted_at IS NULL
     LEFT JOIN messages q ON q.id=r.user_message_id AND q.account_id=l.account_id
       AND q.session_id=s.id AND NOT q.is_bot_message AND q.deleted_at IS NULL
     LEFT JOIN agent_result_deliveries d ON d.request_id=l.request_id AND d.account_id=l.account_id
     LEFT JOIN messages f ON f.id=d.final_message_id AND f.account_id=l.account_id
       AND f.session_id=s.id AND f.is_bot_message AND f.deleted_at IS NULL
       AND f.metadata->>'kind' IN ('final','error')
     LEFT JOIN billing_request_reservations b ON b.request_id=l.request_id AND b.user_id=r.owner_user_id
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

/**
 * 清空多个运行账号下的对话日志，用于 admin 按用户批量清理。
 */
export async function deleteConversationLogsByAccountIds(
  accountIds: string[],
): Promise<number> {
  if (accountIds.length === 0) return 0;
  const result = await getDbPool().query(
    'DELETE FROM conversation_logs WHERE account_id = ANY($1::text[])',
    [accountIds],
  );
  return result.rowCount ?? 0;
}

export async function getConversationLogById(
  id: string,
): Promise<ConversationLogRow | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT
       l.id,
       l.account_id,
       l.request_id,
       COALESCE(p.transcript, '[]'::jsonb) AS transcript,
       l.usage,
       l.charge_waived,
       l.model,
       l.provider,
       p.trace_events,
       p.agent_graph,
       l.agent_graph_summary,
       l.capability_ledger,
       l.created_at
     FROM conversation_logs l
     LEFT JOIN conversation_log_payloads p ON p.log_id = l.id
     WHERE l.id = $1`,
    [id],
  );
  return hydratePiSession(rows[0] as ConversationLogRow | undefined);
}

/**
 * 按 request_id 查单条 log，admin 排障场景使用。
 * 依赖 idx_conversation_logs_request_id B-tree 索引。
 */
export async function getConversationLogByRequestId(
  requestId: string,
): Promise<ConversationLogRow | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT
       l.id,
       l.account_id,
       l.request_id,
       COALESCE(p.transcript, '[]'::jsonb) AS transcript,
       l.usage,
       l.charge_waived,
       l.model,
       l.provider,
       p.trace_events,
       p.agent_graph,
       l.agent_graph_summary,
       l.capability_ledger,
       l.created_at
     FROM conversation_logs l
     LEFT JOIN conversation_log_payloads p ON p.log_id = l.id
     WHERE l.request_id = $1
     ORDER BY l.created_at DESC
     LIMIT 1`,
    [requestId],
  );
  return hydratePiSession(rows[0] as ConversationLogRow | undefined);
}

async function hydratePiSession(
  row: ConversationLogRow | undefined,
): Promise<ConversationLogRow | undefined> {
  if (
    !row?.trace_events?.some(
      (event) =>
        event &&
        typeof event === 'object' &&
        (event as { type?: string }).type === 'pi_session_frame',
    )
  )
    return row;
  const snapshot = await getPiSessionSnapshot(row.request_id, row.account_id);
  if (!snapshot) throw new Error('Missing persisted Pi session frame');
  return {
    ...row,
    trace_events: row.trace_events.map((event) =>
      event &&
      typeof event === 'object' &&
      (event as { type?: string }).type === 'pi_session_frame'
        ? { type: 'pi_session_snapshot', session: snapshot }
        : event,
    ),
  };
}

/**
 * 清理过期 trace_events：把 N 天前的 trace_events 列置 NULL。
 * transcript / usage / agent_graph_summary 等业务数据保留不变。
 *
 * trace 是纯调试数据，保留短期用于排障，过期后释放存储空间。
 * 返回被清理的行数。
 */
export async function purgeExpiredTraceEvents(
  retentionDays: number,
): Promise<number> {
  // 分批 UPDATE 防止生产大数据量时长事务锁表 + WAL 膨胀
  const BATCH_SIZE = 1000;
  let totalCleared = 0;
  while (true) {
    const result = await getDbPool().query(
      `WITH target AS (
         SELECT p.log_id
         FROM conversation_log_payloads p
         JOIN conversation_logs l ON l.id = p.log_id
         WHERE p.trace_events IS NOT NULL
           AND l.created_at < NOW() - (INTERVAL '1 day' * $1)
         LIMIT $2
       ),
       cleared AS (
         UPDATE conversation_log_payloads p
         SET trace_events = NULL
         FROM target t
         WHERE p.log_id = t.log_id
         RETURNING p.log_id
       )
       UPDATE conversation_logs l
       SET trace_event_count = 0
       WHERE l.id IN (SELECT log_id FROM cleared)`,
      [retentionDays, BATCH_SIZE],
    );
    const batch = result.rowCount ?? 0;
    totalCleared += batch;
    if (batch < BATCH_SIZE) break;
  }
  return totalCleared;
}
