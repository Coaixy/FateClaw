import {z} from 'zod';
import {getDbPool} from '#infrastructure/db-pool';
import {transaction} from '#infrastructure/transaction';
export const exceptionQuery=z.object({status:z.enum(['open','investigating','resolved','ignored','all']).default('open'),limit:z.coerce.number().int().min(1).max(200).default(100)}).strict();
export const exceptionPatch=z.object({kind:z.string().min(1).max(64),id:z.string().min(1).max(256),status:z.enum(['open','investigating','resolved','ignored']),note:z.string().max(1000).default(''),assignee:z.string().max(120).nullable().default(null)}).strict();
export async function listExceptions(input:z.infer<typeof exceptionQuery>){
 const status=input.status==='all'?null:input.status;
 const {rows}=await getDbPool().query(`WITH source AS (
  SELECT 'billing' kind,b.request_id id,'待结算/待核对' title,b.created_at time,
    jsonb_build_object('charge_state',b.charge_state,'hold_state',b.hold_state,'user_id',b.user_id) detail
   FROM billing_request_reservations b WHERE b.charge_state='pending' OR b.hold_state='held'
  UNION ALL SELECT 'provider' kind,u.id,'供应商用量或单价缺失' title,u.created_at,
    jsonb_build_object('request_id',u.request_id,'model_id',u.model_id,'usage_known',u.usage_known,'attempt_status',u.attempt_status) detail
   FROM provider_cost_ledger u WHERE u.attempt_status<>'dispatching' AND u.cost IS NULL
  UNION ALL SELECT 'delivery' kind,a.request_id,coalesce(a.outcome,'处理中') title,a.created_at,
    jsonb_build_object('session_id',a.session_id,'outcome',a.outcome,'state',a.state) detail
   FROM agent_requests a WHERE a.state IN ('queued','running','result_ready') OR (a.state='completed' AND a.outcome<>'success')
  UNION ALL SELECT 'memory' kind,m.id,'记忆任务失败或暂停' title,m.updated_at,
    jsonb_build_object('state',m.state,'error_code',m.error_code,'attempts',m.attempts) detail
   FROM memory_jobs m WHERE m.state IN ('failed','paused')
 ), joined AS (
 SELECT source.*,coalesce(o.status,'open') followup_status,o.note,o.assignee,o.updated_at followup_at
 FROM source LEFT JOIN ops_exception_followups o ON o.kind=source.kind AND o.id=source.id
 )
 SELECT * FROM joined WHERE ($1::text IS NULL OR followup_status=$1) ORDER BY time DESC LIMIT $2`,[status,input.limit]);
 return {items:rows};
}
export async function updateException(input:z.infer<typeof exceptionPatch>,updatedBy?:string){
 return transaction(async db=>{
  const result=await db.query(`INSERT INTO ops_exception_followups(kind,id,status,note,assignee,updated_at,updated_by)
   VALUES($1,$2,$3,$4,$5,now(),$6) ON CONFLICT(kind,id) DO UPDATE SET status=EXCLUDED.status,note=EXCLUDED.note,assignee=EXCLUDED.assignee,updated_at=now(),updated_by=EXCLUDED.updated_by RETURNING *`,
   [input.kind,input.id,input.status,input.note,input.assignee,updatedBy??null]);
  return result.rows[0];
 });
}
