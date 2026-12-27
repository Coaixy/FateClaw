import { executorUptime } from '#app/executor-supervisor';
import { getDbPool } from '#infrastructure/db-pool';
import { MAX_ACTIVE_TURNS } from '#runtime/turns/queue';

export async function collectRuntimeStatus() {
  const db = getDbPool();
  const [
    {
      rows: [summary],
    },
    { rows: nodes },
  ] = await Promise.all([
    db.query(`SELECT
    count(*) FILTER(WHERE state='queued')::int queued,
    count(*) FILTER(WHERE state='running')::int running,
    count(*) FILTER(WHERE state='result_ready')::int delivering,
    count(*) FILTER(WHERE outcome='interrupted' AND created_at>=now()-interval '1 day')::int interrupted,
    count(*) FILTER(WHERE outcome='success' AND state='completed')::int completed,
    (SELECT count(*)::int FROM turn_commitments t JOIN agent_requests r USING(request_id) WHERE r.state='completed') unsettled,
    coalesce(max(extract(epoch FROM(now()-created_at))) FILTER(WHERE state='queued'),0)::int oldest,
    percentile_cont(0.5) WITHIN GROUP(ORDER BY (metrics->>'firstAnswerMs')::float8) FILTER(WHERE outcome='success') AS "firstAnswer",
    percentile_cont(0.95) WITHIN GROUP(ORDER BY (metrics->>'firstAnswerMs')::float8) FILTER(WHERE outcome='success') AS "firstAnswerP95",
    percentile_cont(0.95) WITHIN GROUP(ORDER BY (metrics->>'durationMs')::float8) FILTER(WHERE outcome='success') AS "totalTimeP95",
    percentile_cont(0.5) WITHIN GROUP(ORDER BY (metrics->>'durationMs')::float8) FILTER(WHERE outcome='success') AS "totalTime",
    percentile_cont(0.5) WITHIN GROUP(ORDER BY (metrics->>'queueMs')::float8) AS "queueTime"
    FROM agent_requests WHERE engine='shared' AND (created_at>=now()-interval '1 day' OR state IN('queued','running','result_ready'))`),
    db.query(`SELECT m.id,m.display_name AS name,
     CASE WHEN NOT m.enabled THEN 'disabled' WHEN n.cooldown_until>now() THEN 'paused' ELSE 'normal' END AS status,
     count(u.id) FILTER(WHERE u.attempt_status='dispatching')::int active,
     count(u.id)::int calls,count(u.id) FILTER(WHERE u.attempt_status='failure')::int failed,
     count(u.id) FILTER(WHERE u.failure_code IN('rate_limit','shared_pool_rate_limit'))::int limited,
     count(u.id) FILTER(WHERE u.attempt_status<>'dispatching' AND NOT u.usage_known)::int pending,
     percentile_cont(0.5) WITHIN GROUP(ORDER BY u.first_content_ms) AS "firstResponse"
     FROM official_model_pool_nodes n JOIN official_model_configs m ON m.id=n.model_config_id
     LEFT JOIN provider_usage u ON u.model_id=m.id AND u.created_at>=now()-interval '1 day'
     WHERE n.pool_id='default' GROUP BY m.id,n.cooldown_until ORDER BY m.display_name`),
  ]);
  return {
    ...summary,
    nodes,
    limit: MAX_ACTIVE_TURNS,
    uptime: executorUptime(),
    generatedAt: new Date().toISOString(),
  };
}
