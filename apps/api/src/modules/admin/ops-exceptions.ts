import { z } from 'zod';
import { getDbPool } from '#infrastructure/db-pool';

const statuses = ['open', 'investigating', 'resolved', 'ignored'] as const;
const kinds = [
  'billing',
  'order',
  'delivery',
  'model',
  'skill',
  'provider',
  'memory',
] as const;
export const exceptionQuery = z.strictObject({
  status: z.enum([...statuses, 'all']).default('open'),
  kind: z.enum([...kinds, 'all']).default('all'),
  q: z.string().trim().max(128).default(''),
  page: z.coerce.number().int().min(1).max(1000000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export const exceptionPatch = z
  .strictObject({
    kind: z.enum(kinds),
    id: z.string().min(1).max(512),
    status: z.enum(statuses),
    note: z.string().trim().max(1000).default(''),
    assignee: z.string().trim().min(1).max(80).nullable().default(null),
    version: z.string().max(80).default(''),
  })
  .refine((x) => x.status === 'open' || (!!x.assignee && !!x.note), {
    message: '请填写跟进人和处理说明',
  });

// Only operational references and public categories. No message text,
// request bodies, credentials, payment callbacks or provider error payloads.
const sources = `
 SELECT 'billing' kind,b.request_id id,'结算或占用超时' title,b.created_at AS time,b.request_id,
   b.charge_state||' / '||b.hold_state AS reason
 FROM billing_request_reservations b WHERE (b.charge_state='pending' OR b.hold_state='held')
  AND b.updated_at<now()-interval '10 minutes'
 UNION ALL
 SELECT 'order',id,'已支付待核对',created_at,NULL,credit_status FROM recharge_orders
 WHERE status='paid' AND credit_status IS DISTINCT FROM 'credited'
 UNION ALL
 SELECT 'provider',p.id,'用量缺失且无法估算',p.created_at,p.request_id,p.purpose
 FROM provider_public_estimates p WHERE NOT p.usage_known AND p.estimate_cny IS NULL
 UNION ALL
 SELECT 'model',u.id,'模型调用失败',u.created_at,u.request_id,coalesce(u.failure_code,'unknown') FROM provider_usage u
 WHERE u.attempt_status='failure' AND coalesce(u.failure_code,'') NOT IN ('invalid_request','context','content_filter')
 UNION ALL
 SELECT 'delivery',a.request_id,
   CASE WHEN a.state='completed' AND d.delivered IS NOT TRUE THEN '缺少交付记录'
    WHEN a.state='result_ready' THEN '回复等待交付' WHEN a.state IN ('running','queued') THEN '请求已超时'
    ELSE '解读未完成' END,
   a.created_at,a.request_id,coalesce(a.outcome,a.state)
 FROM agent_requests a LEFT JOIN agent_result_deliveries d ON a.request_id=d.request_id AND a.account_id=d.account_id
 WHERE a.engine='shared' AND (
   (a.state='result_ready' AND a.updated_at<now()-interval '2 minutes') OR
   (a.state IN ('queued','running') AND a.deadline_at<now()) OR
   (a.state='completed' AND (d.delivered IS NOT TRUE OR a.outcome NOT IN ('success','user_stop','insufficient_balance','charge_limit','context_limit','invalid_chart'))))
 UNION ALL
 SELECT 'skill',s.request_id||'/'||s.execution_epoch||'/'||s.step_no,'技能或工具失败',s.created_at,s.request_id,left(s.event->>'tool_name',80)
 FROM turn_steps s WHERE s.event->>'tool_status'='failed'
 UNION ALL
 SELECT 'memory',m.id,'记忆任务失败',m.updated_at,m.request_id,coalesce(m.error_code,'unknown')
 FROM memory_jobs m WHERE m.state='failed'`;

export async function listExceptions(raw: unknown) {
  const input = exceptionQuery.parse(raw);
  const { rows } = await getDbPool().query(
    `WITH source AS (${sources}), joined AS (
 SELECT coalesce(s.kind,o.kind) AS kind,coalesce(s.id,o.id) AS id,coalesce(s.title,'原异常已消除') AS title,
  s.id IS NOT NULL AS active,coalesce(s.time,o.updated_at) AS time,s.request_id,s.reason,
  CASE WHEN s.id IS NULL THEN 'resolved' ELSE coalesce(o.status,'open') END AS followup_status,
  o.note,o.assignee,o.updated_at followup_at,coalesce(o.updated_at::text,'') AS version
 FROM source s FULL JOIN ops_exception_followups o USING(kind,id)
 )
 SELECT *,count(*) OVER()::int AS total FROM joined WHERE ($1='all' OR followup_status=$1)
 AND ($2='all' OR kind=$2) AND ($3='' OR strpos(lower(concat_ws(' ',id,request_id,assignee)),lower($3))>0)
 ORDER BY time DESC,kind,id LIMIT $4 OFFSET $5`,
    [
      input.status,
      input.kind,
      input.q,
      input.limit,
      (input.page - 1) * input.limit,
    ],
  );
  return {
    items: rows,
    total: rows[0]?.total ?? 0,
    page: input.page,
    limit: input.limit,
  };
}

export async function updateException(raw: unknown, updatedBy = 'owner') {
  const input = exceptionPatch.parse(raw);
  const { rows } = await getDbPool().query(
    `WITH source AS (${sources}), candidate AS (
  SELECT s.kind,s.id FROM source s LEFT JOIN ops_exception_followups o USING(kind,id)
  WHERE s.kind=$1 AND s.id=$2 AND coalesce(o.updated_at::text,'')=$7
 ) INSERT INTO ops_exception_followups(kind,id,status,note,assignee,updated_at,updated_by)
 SELECT kind,id,$3,$4,$5,clock_timestamp(),$6 FROM candidate
 ON CONFLICT(kind,id) DO UPDATE SET status=EXCLUDED.status,note=EXCLUDED.note,
 assignee=EXCLUDED.assignee,updated_at=clock_timestamp(),updated_by=EXCLUDED.updated_by
 WHERE ops_exception_followups.updated_at::text=$7
 RETURNING kind,id,status,updated_at::text AS version`,
    [
      input.kind,
      input.id,
      input.status,
      input.note,
      input.assignee,
      updatedBy,
      input.version,
    ],
  );
  if (!rows.length)
    throw Object.assign(new Error('异常已消除或跟进状态已更新，请刷新。'), {
      statusCode: 409,
    });
  return rows[0];
}
