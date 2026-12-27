import { publicEstimates } from './public-estimates.js';
import { getDbPool } from '#infrastructure/db-pool';

// Each supplier call counts once, including retries and calls with no charge to
// the user. Aggregate separately to avoid multiplying a turn's revenue by its calls.
export async function costReport() {
  const db = getDbPool();
  const {
    rows: [summary],
  } = await db.query(`
    WITH turns AS (
      SELECT request_id,actual_charge_coins FROM billing_request_reservations b
      WHERE charged_at BETWEEN now()-interval '30 days' AND now() AND charge_state='charged'
        AND NOT EXISTS(SELECT 1 FROM agent_requests a WHERE a.request_id=b.request_id AND a.engine='shared'
          AND a.first_attempt_at IS NULL)
        AND (metadata ? 'wallet' OR metadata->>'metered'='true' OR EXISTS(SELECT 1 FROM provider_usage u WHERE u.request_id=b.request_id AND u.purpose='chat'))
    ), totals AS (
      SELECT COALESCE(sum(cost) FILTER(WHERE purpose='chat'),0)::float8 chat,
        COALESCE(sum(cost) FILTER(WHERE purpose='memory'),0)::float8 memory,
        COALESCE(sum(cost) FILTER(WHERE purpose='preview'),0)::float8 preview,
        count(*) FILTER(WHERE cost IS NULL AND purpose='chat')::int chat_unknown,
        count(*) FILTER(WHERE cost IS NULL AND purpose='memory')::int memory_unknown,
        count(*) FILTER(WHERE cost IS NULL AND purpose='preview')::int preview_unknown,
        count(*)::int calls,count(*) FILTER(WHERE usage_known)::int known,
        count(*) FILTER(WHERE usage_known AND input_rate IS NOT NULL AND output_rate IS NOT NULL)::int priced,
        count(*) FILTER(WHERE NOT usage_known AND attempt_status<>'dispatching')::int unknown,
        count(*) FILTER(WHERE input_rate IS NULL OR output_rate IS NULL)::int unpriced,
        count(*) FILTER(WHERE attempt_status='dispatching')::int dispatching,
        count(*) FILTER(WHERE cost IS NULL)::int incomplete
      FROM provider_cost_ledger WHERE created_at BETWEEN now()-interval '30 days' AND now()
    )
    SELECT totals.*, (SELECT count(*)::int FROM turns) turns,
      (SELECT COALESCE(sum(actual_charge_coins),0)::float8 FROM turns) revenue,
      (SELECT count(*)::int FROM turns t WHERE NOT EXISTS(
        SELECT 1 FROM provider_usage c WHERE c.request_id=t.request_id AND c.purpose='chat'
      )) missing
    FROM totals`);
  const { rows: rates } = await db.query(`
    SELECT n.model_config_id id,m.display_name name,m.model_name model,p.revision,n.revision node_revision,
      r.input_rate::float8 input,r.output_rate::float8 output
    FROM official_model_pool_nodes n JOIN official_model_configs m ON m.id=n.model_config_id
    JOIN official_model_pool_settings p ON p.id=n.pool_id
    LEFT JOIN provider_rates r ON r.model_id=n.model_config_id
    WHERE n.pool_id='default' ORDER BY m.created_at,m.id`);
  return { summary, rates, deepseek: await publicEstimates(db) };
}
export async function setRate(
  id: string,
  input: number,
  output: number,
  revision: number,
) {
  return (
    await getDbPool().query(
      `WITH current_pool AS (
       SELECT id FROM official_model_pool_settings WHERE id='default' AND revision=$4 FOR SHARE
     )
     INSERT INTO provider_rates(model_id,input_rate,output_rate)
     SELECT model_config_id,$2,$3 FROM official_model_pool_nodes JOIN current_pool ON pool_id=current_pool.id
     WHERE model_config_id=$1
     ON CONFLICT(model_id) DO UPDATE SET input_rate=EXCLUDED.input_rate,output_rate=EXCLUDED.output_rate,updated_at=clock_timestamp()`,
      [id, input, output, revision],
    )
  ).rowCount;
}
