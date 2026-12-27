import { getAgentDbPool } from './agent-db.js';
import type { RuntimeModelPoolNode } from '@fateclaw/contracts/model-settings';

export interface ModelPoolClaim {
  generation: number;
  token: string | null;
}

export interface RoutingSample {
  id: string;
  samples: number;
  failures: number;
  throttled: number;
  pending: number;
  firstMs: number | null;
  consecutive: number;
}

// Damp short and sparse series. Keep a minimum fraction for recovered nodes.
// Hard gates (revision, cooldown, exclusive probe, capacity) are checked separately.
export function routingFactor(sample?: RoutingSample) {
  if (!sample) return 1;
  const { samples, failures, throttled, firstMs, pending, consecutive } =
    sample;
  const reliability = (samples - failures + 4) / (samples + 4 + 2 * throttled);
  const latency =
    firstMs === null
      ? 1
      : 1 /
        (1 + (Math.max(0, firstMs - 1000) / 3500) * Math.min(1, samples / 5));
  const pressure = 1 / (1 + pending * 0.25 + consecutive * 0.5);
  return Math.max(0.05, Math.min(1, reliability * latency * pressure));
}

export interface ModelPoolHealthStore {
  recent?(nodes: RuntimeModelPoolNode[]): Promise<Map<string, RoutingSample>>;
  claim(
    node: RuntimeModelPoolNode,
    token: string,
  ): Promise<ModelPoolClaim | null>;
  finish(
    node: RuntimeModelPoolNode,
    claim: ModelPoolClaim,
    outcome: 'success' | 'failure' | 'release',
  ): Promise<void>;
}

export const databaseModelPoolHealth: ModelPoolHealthStore = {
  async recent(nodes) {
    // Use the time index to bound work independently of the size of the ledger.
    // Avoid inheriting observations from a replaced model or a previous revision.
    const { rows } = await getAgentDbPool().query<RoutingSample>(
      `
      WITH recent AS MATERIALIZED (
        SELECT model_id,model_revision,attempt_status,failure_code,first_content_ms,created_at
        FROM provider_usage WHERE created_at>now()-interval '30 minutes' AND purpose='chat'
        ORDER BY created_at DESC LIMIT 2000
      )
      SELECT n.model_config_id id,n.failure_count AS consecutive,
        count(*) FILTER(WHERE u.attempt_status IN ('failure','success'))::int samples,
        count(*) FILTER(WHERE u.attempt_status='failure')::int failures,
        count(*) FILTER(WHERE u.attempt_status='failure' AND u.failure_code IN ('rate_limit','shared_pool_rate_limit','overloaded'))::int throttled,
        count(*) FILTER(WHERE u.attempt_status='dispatching' AND u.created_at>now()-interval '8 minutes')::int pending,
        percentile_disc(0.75) WITHIN GROUP (ORDER BY u.first_content_ms) FILTER(WHERE u.attempt_status='success' AND u.first_content_ms>=0) AS "firstMs"
      FROM unnest($1::text[],$2::integer[]) r(id,rev)
      JOIN official_model_pool_nodes n ON n.model_config_id=r.id AND n.revision=r.rev
      LEFT JOIN recent u ON u.model_id=r.id AND u.model_revision=r.rev
        AND coalesce(u.failure_code,'') NOT IN ('invalid_request','context','content_filter')
      GROUP BY n.model_config_id,n.failure_count`,
      [nodes.map((n) => n.modelConfigId), nodes.map((n) => n.revision)],
    );
    return new Map(rows.map((x) => [x.id, x]));
  },
  async claim(node, token) {
    const { rows } = await getAgentDbPool().query<ModelPoolClaim>(
      `UPDATE official_model_pool_nodes node SET
         probe_token=CASE WHEN node.cooldown_until IS NOT NULL THEN $3 ELSE NULL END,
         probe_until=CASE WHEN node.cooldown_until IS NOT NULL THEN now()+interval '200 seconds' ELSE NULL END
       FROM official_model_configs model
       WHERE node.model_config_id=$1 AND node.revision=$2
         AND model.id=node.model_config_id AND model.enabled
         AND (node.cooldown_until IS NULL OR (node.cooldown_until<=now()
           AND (node.probe_until IS NULL OR node.probe_until<=now())))
       RETURNING node.health_generation AS generation, node.probe_token AS token`,
      [node.modelConfigId, node.revision, token],
    );
    return rows[0] ?? null;
  },
  async finish(node, claim, outcome) {
    await getAgentDbPool().query(
      `UPDATE official_model_pool_nodes SET
         health_generation=health_generation+CASE WHEN $5='failure' OR ($5='success' AND $4::text IS NOT NULL) THEN 1 ELSE 0 END,
         failure_count=CASE WHEN $5='failure' THEN failure_count+1 WHEN $5='success' THEN 0 ELSE failure_count END,
         cooldown_until=CASE WHEN $5='failure' THEN now()+make_interval(secs=>LEAST(300,30*power(2,LEAST(failure_count,4)))::int)
           WHEN $5='success' THEN NULL ELSE cooldown_until END,
         probe_token=NULL, probe_until=NULL
       WHERE model_config_id=$1 AND revision=$2 AND health_generation=$3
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
