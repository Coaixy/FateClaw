import type { TurnHost } from '@fateclaw/contracts/agent';
import type { RuntimeModelPoolNode } from '@fateclaw/contracts/model-settings';
import type { PoolClient } from 'pg';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';

export class BackgroundBusy extends Error {
  constructor() {
    super('前台会话正在使用模型，请稍后重试。');
  }
}

type BackgroundPurpose = 'preview' | 'memory' | 'health';
type NodeRef = Pick<RuntimeModelPoolNode, 'modelConfigId'> & {
  revision?: number;
};

export async function checkCapacity(
  db: PoolClient,
  node: NodeRef,
  purpose: 'chat' | BackgroundPurpose,
) {
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtext('letfate:provider-capacity'))",
  );
  if (purpose !== 'chat')
    await db.query("SELECT pg_advisory_xact_lock(hashtext('letfate:claim'))");
  const {
    rows: [current],
  } = await db.query(
    `SELECT m.revision, m.cooldown_until>now() AS paused,
    CASE WHEN $3::boolean THEN
      (SELECT count(*)::int FROM turns WHERE (state='queued' OR (state='running' AND lease_until>now())))
      ELSE 0 END AS foreground,
    (SELECT count(*)::int FROM model_calls u LEFT JOIN model_nodes x ON x.id=u.model_id
       WHERE u.attempt_status='dispatching' AND u.created_at>now()-interval '8 minutes'
       AND (u.model_id=m.id
         OR coalesce(nullif(lower(split_part(x.base_url,'/',3)),''),x.pi_api)
          =coalesce(nullif(lower(split_part(m.base_url,'/',3)),''),m.pi_api))) AS used,
    (SELECT count(*)::int FROM model_calls WHERE attempt_status='dispatching' AND purpose<>'chat'
       AND created_at>now()-interval '8 minutes') AS background
  FROM model_nodes m CROSS JOIN model_service p
  WHERE m.id=$1 AND p.id='default' AND m.enabled AND p.enabled
    AND ($2::integer IS NULL OR m.revision=$2) FOR SHARE OF m,p`,
    [node.modelConfigId, node.revision ?? null, purpose !== 'chat'],
  );
  if (!current) return 'missing';
  if (
    current.paused ||
    current.used >= 8 ||
    (purpose !== 'chat' &&
      (current.used >= 6 ||
        current.background >= 2 ||
        current.foreground + current.background >= 6))
  )
    return 'busy';
  return { revision: Number(current.revision) };
}

export async function startBackgroundAttempt(
  id: string,
  node: NodeRef,
  purpose: BackgroundPurpose,
  requestId?: string,
  estimatedInput?: number,
) {
  await transaction(async (db) => {
    const capacity = await checkCapacity(db, node, purpose);
    if (capacity === 'missing')
      throw new Error('该节点已更改或停用，请刷新后重试。');
    if (capacity === 'busy') throw new BackgroundBusy();
    const result = await db.query(
      `INSERT INTO model_calls(id,model_id,request_id,purpose,input_tokens,output_tokens,usage_known,attempt_status,model_revision,estimated_input)
    VALUES($1,$2,$3,$4,0,0,false,'dispatching',$5,$6) ON CONFLICT DO NOTHING`,
      [
        id,
        node.modelConfigId,
        requestId ?? null,
        purpose,
        capacity.revision,
        estimatedInput ?? null,
      ],
    );
    if (!result.rowCount) throw new Error('该请求已受理，请勿重复发送。');
  });
}
export async function endBackgroundAttempt(
  id: string,
  usage: Omit<Parameters<TurnHost['afterModel']>[0], 'attemptId'>,
) {
  await getDbPool().query(
    `UPDATE model_calls SET attempt_status=$2,input_tokens=$3,output_tokens=$4,usage_known=$5,
  first_content_ms=$6,finished_at=clock_timestamp(),failure_code=$7,cache_read_tokens=$8,estimated_output=$9 WHERE id=$1 AND attempt_status IN('dispatching','unknown') AND purpose<>'chat'`,
    [
      id,
      usage.outcome,
      usage.input,
      usage.output,
      usage.known,
      usage.firstContentMs ?? null,
      usage.failureCode ?? null,
      usage.cacheRead ?? null,
      usage.estimatedOutput ?? null,
    ],
  );
}

export async function expireBackgroundAttempts() {
  await getDbPool()
    .query(`UPDATE model_calls SET attempt_status='unknown',finished_at=clock_timestamp()
   WHERE purpose<>'chat' AND attempt_status='dispatching' AND created_at<=now()-interval '8 minutes'`);
}
