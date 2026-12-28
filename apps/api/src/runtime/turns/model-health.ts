import { getDbPool } from '#infrastructure/db-pool';
import type {
  ModelPoolClaim,
  RoutingSample,
  ModelPoolHealthStore,
} from '@fateclaw/contracts/model-settings';
export const databaseModelPoolHealth: ModelPoolHealthStore = {
  async recent(nodes) {
    const { rows } = await getDbPool().query<RoutingSample>(
      `
      WITH recent AS MATERIALIZED (
        SELECT model_id,model_revision,attempt_status,failure_code,first_content_ms,created_at
        FROM model_calls WHERE created_at>now()-interval '30 minutes' AND purpose='chat'
        ORDER BY created_at DESC LIMIT 2000
      )
      SELECT n.id id,n.failure_count AS consecutive,
        count(*) FILTER(WHERE u.attempt_status IN ('failure','success'))::int samples,
        count(*) FILTER(WHERE u.attempt_status='failure')::int failures,
        count(*) FILTER(WHERE u.attempt_status='failure' AND u.failure_code IN ('rate_limit','shared_pool_rate_limit','overloaded'))::int throttled,
        count(*) FILTER(WHERE u.attempt_status='dispatching' AND u.created_at>now()-interval '8 minutes')::int pending,
        percentile_disc(0.75) WITHIN GROUP (ORDER BY u.first_content_ms) FILTER(WHERE u.attempt_status='success' AND u.first_content_ms>=0) AS "firstMs"
      FROM unnest($1::text[],$2::integer[]) r(id,rev)
      JOIN model_nodes n ON n.id=r.id AND n.revision=r.rev
      LEFT JOIN recent u ON u.model_id=r.id AND u.model_revision=r.rev
        AND coalesce(u.failure_code,'') NOT IN ('invalid_request','context','content_filter')
      GROUP BY n.id,n.failure_count`,
      [nodes.map((n) => n.modelConfigId), nodes.map((n) => n.revision)],
    );
    return new Map(rows.map((x) => [x.id, x]));
  },
  async claim(node, token) {
    const { rows } = await getDbPool().query<ModelPoolClaim>(
      `UPDATE model_nodes node SET
         probe_token=CASE WHEN node.cooldown_until IS NOT NULL THEN $3 ELSE NULL END,
         probe_until=CASE WHEN node.cooldown_until IS NOT NULL THEN now()+interval '200 seconds' ELSE NULL END
       WHERE node.id=$1 AND node.revision=$2
         AND node.enabled
         AND (node.cooldown_until IS NULL OR (node.cooldown_until<=now()
           AND (node.probe_until IS NULL OR node.probe_until<=now())))
       RETURNING node.health_generation AS generation, node.probe_token AS token`,
      [node.modelConfigId, node.revision, token],
    );
    return rows[0] ?? null;
  },
  async finish(node, claim, outcome) {
    await getDbPool().query(
      `UPDATE model_nodes SET
         health_generation=health_generation+CASE WHEN $5='failure' OR ($5='success' AND $4::text IS NOT NULL) THEN 1 ELSE 0 END,
         failure_count=CASE WHEN $5='failure' THEN failure_count+1 WHEN $5='success' THEN 0 ELSE failure_count END,
         cooldown_until=CASE WHEN $5='failure' THEN now()+make_interval(secs=>LEAST(300,30*power(2,LEAST(failure_count,4)))::int)
           WHEN $5='success' THEN NULL ELSE cooldown_until END,
         probe_token=NULL, probe_until=NULL
       WHERE id=$1 AND revision=$2 AND health_generation=$3
         AND probe_token IS NOT DISTINCT FROM $4::text`,
      [
        node.modelConfigId,
        node.revision,
        claim.generation,
        claim.token,
        outcome,
      ],
    );
  },
};
