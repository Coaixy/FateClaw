import type { TurnHost } from '@fateclaw/contracts/agent';
import type { RuntimeModelPoolNode } from '@fateclaw/contracts/model-settings';
import type { PoolClient } from 'pg';
import { getDbPool } from '#infrastructure/db-pool';
import { transaction } from '#infrastructure/transaction';

type BackgroundPurpose = 'preview' | 'memory' | 'health';
type NodeRef = Pick<RuntimeModelPoolNode, 'modelConfigId'> & {
  revision?: number;
};

// Registration is serialized only for the short check + insert transaction.
// Count shared endpoints and credential references, never the credential value.
// Two background jobs may use spare slots. The foreground may use all eight.
export async function checkCapacity(
  db: PoolClient,
  node: NodeRef,
  purpose: 'chat' | BackgroundPurpose,
) {
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtext('letfate:provider-capacity'))",
  );
  const {
    rows: [current],
  } = await db.query(
    `SELECT n.revision, n.cooldown_until>now() AS paused,
    (SELECT count(*)::int FROM provider_usage u LEFT JOIN official_model_configs x ON x.id=u.model_id
       WHERE u.attempt_status='dispatching' AND u.created_at>now()-interval '8 minutes'
       AND (u.model_id=m.id OR (nullif(x.api_key_secret_key,'')=m.api_key_secret_key)
         OR coalesce(nullif(lower(split_part(x.base_url,'/',3)),''),x.pi_api)
          =coalesce(nullif(lower(split_part(m.base_url,'/',3)),''),m.pi_api))) AS used,
    (SELECT count(*)::int FROM provider_usage WHERE attempt_status='dispatching' AND purpose<>'chat'
       AND created_at>now()-interval '8 minutes') AS background
  FROM official_model_pool_nodes n JOIN official_model_configs m ON m.id=n.model_config_id
    JOIN official_model_pool_settings p ON p.id=n.pool_id
  WHERE n.model_config_id=$1 AND n.pool_id='default' AND m.enabled AND p.enabled
    AND ($2::integer IS NULL OR n.revision=$2) FOR SHARE OF n,m,p`,
    [node.modelConfigId, node.revision ?? null],
  );
  if (!current) return 'missing';
  if (
    current.paused ||
    current.used >= 8 ||
    (purpose !== 'chat' && (current.used >= 6 || current.background >= 2))
  )
    return 'busy';
  return { revision: Number(current.revision) };
}

// Non-customer work has no wallet entry. Register each attempt before I/O
// so an interrupted attempt is distinguishable from a zero-token response.
export async function startBackgroundAttempt(
  id: string,
  node: NodeRef,
  purpose: BackgroundPurpose,
  requestId?: string,
) {
  await transaction(async (db) => {
    const capacity = await checkCapacity(db, node, purpose);
    if (capacity === 'missing')
      throw new Error('该节点已更改或停用，请刷新后重试。');
    if (capacity === 'busy')
      throw new Error('该节点正在处理其他任务，请稍后重试。');
    const result = await db.query(
      `INSERT INTO provider_usage(id,model_id,request_id,purpose,input_tokens,output_tokens,usage_known,attempt_status,model_revision)
    VALUES($1,$2,$3,$4,0,0,false,'dispatching',$5) ON CONFLICT DO NOTHING`,
      [id, node.modelConfigId, requestId ?? null, purpose, capacity.revision],
    );
    if (!result.rowCount) throw new Error('该请求已受理，请勿重复发送。');
  });
}
export async function endBackgroundAttempt(
  id: string,
  usage: Omit<Parameters<TurnHost['afterModel']>[0], 'attemptId'>,
) {
  await getDbPool().query(
    `UPDATE provider_usage SET attempt_status=$2,input_tokens=$3,output_tokens=$4,usage_known=$5,
  first_content_ms=$6,finished_at=clock_timestamp(),failure_code=$7 WHERE id=$1 AND attempt_status IN('dispatching','unknown') AND purpose<>'chat'`,
    [
      id,
      usage.outcome,
      usage.input,
      usage.output,
      usage.known,
      usage.firstContentMs ?? null,
      usage.failureCode ?? null,
    ],
  );
}

export async function expireBackgroundAttempts() {
  await getDbPool()
    .query(`UPDATE provider_usage SET attempt_status='unknown',finished_at=clock_timestamp()
   WHERE purpose<>'chat' AND attempt_status='dispatching' AND created_at<=now()-interval '8 minutes'`);
}
