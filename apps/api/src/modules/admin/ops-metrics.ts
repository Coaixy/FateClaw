import {z} from 'zod';
import {getDbPool} from '#infrastructure/db-pool';
export const metricsQuery=z.object({days:z.coerce.number().int().min(1).max(365).default(30)}).strict();
export async function opsMetrics(days:number){
 const {rows:[row]}=await getDbPool().query(`WITH turns AS (
  SELECT a.request_id,a.session_id,a.owner_user_id,a.created_at,a.outcome,a.decision,
    (a.decision->>'boardOrigin' IN ('selected','continued')) reused,
    EXISTS(SELECT 1 FROM agent_requests q WHERE q.session_id=a.session_id AND q.created_at>a.created_at AND q.created_at<a.created_at+interval '24 hours' AND q.input->>'questionId' IS NOT NULL) followup
   FROM agent_requests a WHERE a.engine='shared' AND a.created_at>=now()-$1::int*interval '1 day'
 ), costs AS (
  SELECT cost FROM provider_cost_ledger WHERE created_at>=now()-$1::int*interval '1 day' AND cost IS NOT NULL
 )
 SELECT count(*)::int turns,
  count(*) FILTER(WHERE outcome='success')::int completed,
  count(*) FILTER(WHERE outcome='success' AND NOT followup)::int first_answers,
  count(*) FILTER(WHERE followup)::int followups,
  count(*) FILTER(WHERE reused)::int board_reuse,
  count(*) FILTER(WHERE reused AND outcome='success')::int board_reuse_success,
  count(*) FILTER(WHERE outcome='success' AND (decision->>'fact_field') IS NOT NULL)::int fact_conflicts,
  (SELECT coalesce(avg(cost),0)::float8 FROM costs) avg_provider_cost,
  (SELECT count(*)::int FROM provider_cost_ledger WHERE created_at>=now()-$1::int*interval '1 day' AND cost IS NULL) cost_gaps
 FROM turns`,[days]);
 return {days,...row,disclaimer:'仅统计已记录的请求和已知供应商成本。缺失用量或价格不按零成本计入。'};
}
