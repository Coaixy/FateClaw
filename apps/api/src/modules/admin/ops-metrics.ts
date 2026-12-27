import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';
import { publicEstimates } from '#modules/billing/public-estimates';
export const metricsQuery = z
  .object({ days: z.coerce.number().int().min(1).max(365).default(30) })
  .strict();
export async function opsMetrics(days: number) {
  const db = getDbPool();
  // Rank across all prior activity, then restrict the reporting window.
  // An answer to a question card is counted separately from a free follow-up.
  const {
    rows: [row],
  } = await db.query(
    `WITH ranked AS (
  SELECT a.request_id,a.session_id,a.owner_user_id,a.created_at,a.outcome,a.decision,a.state,
    (a.created_at AT TIME ZONE 'Asia/Shanghai')::date AS day,
    row_number() OVER(PARTITION BY a.owner_user_id,a.session_id ORDER BY a.created_at,a.request_id) AS position,
    a.state='completed' AND a.outcome='success' AS ok,
    coalesce(a.decision->>'answered'='true',false) AS form,
    a.decision->>'boardOrigin' IN ('selected','continued') AS reused,
    CASE WHEN jsonb_typeof(a.metrics->'firstAnswerMs')='number' THEN (a.metrics->>'firstAnswerMs')::float8 END AS first_ms
   FROM agent_requests a WHERE a.engine='shared' AND a.created_at<=now()
 ), turns AS (
   SELECT * FROM ranked WHERE created_at>=now()-$1::int*interval '1 day'
 ), first_success AS (
   SELECT owner_user_id,min(day) AS cohort,min(created_at) AS first_at
   FROM ranked WHERE ok GROUP BY owner_user_id
 ), returns AS (
   SELECT f.owner_user_id,f.cohort,bool_or(r.day=f.cohort+1) AS d1,bool_or(r.day=f.cohort+7) AS d7,
      (now() AT TIME ZONE 'Asia/Shanghai')::date-f.cohort AS age
   FROM first_success f JOIN ranked r USING(owner_user_id)
   WHERE f.first_at>=now()-$1::int*interval '1 day' AND r.ok GROUP BY f.owner_user_id,f.cohort
 ), retention AS (
   SELECT count(*) FILTER(WHERE age>1)::int AS eligible_1,count(*) FILTER(WHERE age>1 AND d1)::int AS retained_1,
          count(*) FILTER(WHERE age>7)::int AS eligible_7,count(*) FILTER(WHERE age>7 AND d7)::int AS retained_7 FROM returns
 ), costs AS (
   SELECT request_id,sum(estimate_cny) AS cost,bool_and(estimate_cny IS NOT NULL) AS covered,
     bool_or(NOT usage_known) AS inferred
   FROM provider_public_estimates WHERE purpose='chat' AND request_id IN (SELECT request_id FROM turns)
   GROUP BY request_id
 ), totals AS (
 SELECT count(*)::int turns,
   count(*) FILTER(WHERE ok)::int completed,
   count(*) FILTER(WHERE position=1)::int first_turns,
   count(*) FILTER(WHERE ok AND position=1)::int first_answers,
   count(*) FILTER(WHERE position>1 AND NOT form)::int followups,
   count(*) FILTER(WHERE form)::int form_replies,
   count(DISTINCT(owner_user_id,session_id))::int sessions,
   count(DISTINCT(owner_user_id,session_id)) FILTER(WHERE position>1 AND NOT form)::int followup_sessions,
   count(*) FILTER(WHERE reused)::int board_reuse,
   count(*) FILTER(WHERE reused AND ok)::int board_reuse_success,
   count(*) FILTER(WHERE outcome='fact_conflict')::int fact_conflicts,
   percentile_disc(0.95) WITHIN GROUP(ORDER BY first_ms) FILTER(WHERE ok AND first_ms IS NOT NULL) first_p95,
   avg(cost) FILTER(WHERE covered)::float8 avg_turn_cny,
   count(*) FILTER(WHERE covered)::int cost_turns,
   count(*) FILTER(WHERE covered AND inferred)::int estimated_turns
  FROM turns LEFT JOIN costs USING(request_id)
 ) SELECT * FROM totals CROSS JOIN retention`,
    [days],
  );
  const estimate = await publicEstimates(db, days);
  return {
    days,
    ...row,
    estimate,
    avg_provider_cost:
      estimate.covered && estimate.total !== null
        ? estimate.total / estimate.covered
        : null,
    cost_gaps: estimate.calls - estimate.covered,
    disclaimer:
      '价格仅按 DeepSeek 公开价估算，单位为元。未覆盖的调用不参与均值。用户积分单独结算。',
  };
}
