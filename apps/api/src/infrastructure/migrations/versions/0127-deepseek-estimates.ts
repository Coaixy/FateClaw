import type { DatabaseMigration } from '#infrastructure/migrations/types';

// Historical requests retain no prompt bodies here. Use lengths only for
// an unattributed first attempt. Never assign a later retry's answer to it.
export const legacyEstimateBasis = `WITH shape AS (
  SELECT u.id,u.model_id,u.model_revision,u.purpose,u.request_id,u.usage_known,u.input_tokens,u.output_tokens,u.attempt_status,
    a.account_id,a.user_message_id,a.session_id,a.owner_user_id,
    coalesce(nullif(n.entry->>'model',''),nullif(mem.model,'unknown'),
      CASE WHEN c.revision=u.model_revision OR u.model_revision IS NULL THEN m.model_name END) AS model,
    n.entry->>'model' IS NULL AND nullif(mem.model,'unknown') IS NULL AND
      (u.model_revision IS NULL OR c.revision IS DISTINCT FROM u.model_revision) inferred,
    lower(CASE WHEN n.entry IS NOT NULL THEN n.entry->>'baseUrl' ELSE m.base_url END) AS endpoint,
    row_number() OVER(PARTITION BY u.request_id ORDER BY u.created_at,u.id) AS position
  FROM provider_usage u
  LEFT JOIN agent_requests a ON u.purpose='chat' AND u.request_id=a.request_id
  LEFT JOIN LATERAL (
    SELECT value AS entry FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(a.runtime->'poolNodes')='array' THEN a.runtime->'poolNodes' ELSE '[]' END
    ) WHERE value->>'modelConfigId'=u.model_id
     AND (u.model_revision IS NULL OR value->>'revision'=u.model_revision::text) LIMIT 1
  ) n ON true
  LEFT JOIN memory_usage mem ON u.purpose='memory' AND u.id='memory:'||mem.id
  LEFT JOIN official_model_configs m ON m.id=u.model_id
  LEFT JOIN official_model_pool_nodes c ON c.model_config_id=u.model_id
), local_inputs AS (
  SELECT s.id,s.model_id,s.model_revision,s.model,s.usage_known,s.input_tokens,
    ceil((length(q.content)+octet_length(q.content))/4.0)::bigint AS question_tokens
  FROM shape s JOIN messages q ON q.id=s.user_message_id AND q.account_id=s.account_id AND q.user_id=s.owner_user_id AND q.session_id=s.session_id
  JOIN chat_sessions h ON h.id=q.session_id AND h.account_id=q.account_id AND h.user_id=q.user_id
  WHERE s.purpose='chat' AND s.position=1 AND s.attempt_status<>'dispatching'
    AND q.deleted_at IS NULL AND h.deleted_at IS NULL
), typical AS (
  SELECT model_id,model_revision,model,
    percentile_disc(0.5) WITHIN GROUP(ORDER BY input_tokens-question_tokens) AS overhead
  FROM local_inputs WHERE usage_known AND input_tokens>=question_tokens
    GROUP BY model_id,model_revision,model HAVING count(*)>=3
)
SELECT s.id,lower(trim(s.model)) AS estimated_model,s.inferred AS model_inferred,
  coalesce(s.endpoint ~ '^https://api[.]deepseek[.]com(:443)?(/|$)',false) AS direct_deepseek,
  CASE WHEN NOT s.usage_known AND q.question_tokens>0 THEN q.question_tokens+coalesce(t.overhead,0) END AS estimated_input,
  CASE WHEN NOT s.usage_known AND q.question_tokens>0 THEN CASE WHEN t.overhead IS NULL THEN 'question' ELSE 'median' END END AS estimate_method,
  NULL::bigint AS estimated_output,NULL::bigint AS cache_read_tokens
FROM shape s LEFT JOIN local_inputs q ON q.id=s.id
LEFT JOIN typical t ON t.model_id=s.model_id AND t.model_revision IS NOT DISTINCT FROM s.model_revision AND t.model=s.model`;

// RMB per million tokens. Tariff captured on 2026-12-27 from
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing and /zh-cn/updates/.
// Retain past effective intervals when publishing a new price revision.
export const publicEstimateProjection = `WITH measured AS (
 SELECT u.id,u.request_id,u.purpose,u.model_id,u.model_revision,u.created_at,u.usage_known,
    b.estimated_model,b.model_inferred,b.direct_deepseek,u.attempt_status,
    u.created_at AT TIME ZONE 'Asia/Shanghai' AS local_time,
    CASE WHEN u.usage_known THEN 'receipt' ELSE b.estimate_method END AS method,
    CASE WHEN u.usage_known THEN u.input_tokens ELSE b.estimated_input END AS input_total,
    CASE WHEN u.usage_known THEN u.output_tokens ELSE b.estimated_output END AS output_total,
    CASE WHEN u.usage_known AND b.cache_read_tokens BETWEEN 0 AND u.input_tokens THEN b.cache_read_tokens END AS cached,
    CASE
      WHEN u.created_at>=timestamptz '2026-09-10 00:00:00+08' AND b.estimated_model IN
        ('deepseek-flash','deepseek-v4.1-flash','deepseek-v4-flash','deepseek-v4-flash-vision-exp',
         'deepseek-v4.1-flash-1017','deepseek-v4.1-flash-1214') THEN 'Flash'
      WHEN u.created_at>=timestamptz '2026-08-17 00:00:00+08' AND b.estimated_model IN
        ('deepseek-v4-pro','deepseek-v4-pro-0813') THEN 'Pro'
    END AS tier
 FROM provider_cost_ledger u JOIN estimate_basis b USING(id)
 WHERE u.attempt_status<>'dispatching'
), tariff AS (
 SELECT measured.*,
   CASE WHEN extract(isodow FROM local_time)<=5
     AND (extract(hour FROM local_time) BETWEEN 9 AND 11 OR extract(hour FROM local_time) BETWEEN 14 AND 17)
     AND NOT (local_time::date BETWEEN '2026-09-25' AND '2026-09-27'
       OR local_time::date BETWEEN '2026-10-01' AND '2026-10-07'
       OR local_time::date BETWEEN '2027-01-01' AND '2027-01-03'
       OR local_time::date BETWEEN '2027-02-05' AND '2027-02-13'
       OR local_time::date BETWEEN '2027-04-03' AND '2027-04-05'
       OR local_time::date BETWEEN '2027-05-01' AND '2027-05-05'
       OR local_time::date IN ('2027-06-09','2027-09-15')
       OR local_time::date BETWEEN '2027-10-01' AND '2027-10-07')
     THEN 2 ELSE 1 END AS factor
 FROM measured
), prices AS (
 SELECT tariff.*,
   factor * CASE tier WHEN 'Flash' THEN 0.02 WHEN 'Pro' THEN 0.15 END AS hit_price,
   factor * CASE tier WHEN 'Flash' THEN 1.0 WHEN 'Pro' THEN 4.5 END AS miss_price,
   factor * CASE tier WHEN 'Flash' THEN 4.0 WHEN 'Pro' THEN 13.5 END AS output_price
 FROM tariff
)
SELECT prices.*,
  CASE WHEN tier IS NOT NULL AND input_total IS NOT NULL THEN
    ((input_total-coalesce(cached,0))*miss_price + coalesce(cached,0)*hit_price +
     coalesce(output_total,0)*output_price)/1000000 END AS estimate_cny
FROM prices`;

export const deepseekEstimatesMigration: DatabaseMigration = {
  id: '0127_deepseek_estimates',
  description:
    'Keep public RMB cost projections separate from receipts and credit settlement',
  async up(db) {
    await db.query(`
    ALTER TABLE provider_usage
      ADD COLUMN estimated_model text,
      ADD COLUMN model_inferred boolean NOT NULL DEFAULT false,
      ADD COLUMN direct_deepseek boolean NOT NULL DEFAULT false,
      ADD COLUMN cache_read_tokens bigint CHECK(cache_read_tokens>=0),
      ADD COLUMN estimated_input bigint CHECK(estimated_input>=0),
      ADD COLUMN estimated_output bigint CHECK(estimated_output>=0),
      ADD COLUMN estimate_method text;
    WITH initial AS (${legacyEstimateBasis})
    UPDATE provider_usage u SET estimated_model=i.estimated_model,model_inferred=i.model_inferred,
      direct_deepseek=i.direct_deepseek,estimated_input=i.estimated_input,estimate_method=i.estimate_method
    FROM initial i WHERE i.id=u.id AND i.estimated_model IS NOT NULL;
    CREATE FUNCTION snapshot_provider_model() RETURNS trigger LANGUAGE plpgsql AS $fn$
    BEGIN
      SELECT lower(trim(m.model_name)),coalesce(lower(m.base_url) ~ '^https://api[.]deepseek[.]com(:443)?(/|$)',false)
      INTO NEW.estimated_model,NEW.direct_deepseek FROM official_model_configs m
        LEFT JOIN official_model_pool_nodes n ON n.model_config_id=m.id
        WHERE m.id=NEW.model_id AND (NEW.model_revision IS NULL OR NEW.model_revision=n.revision);
      NEW.direct_deepseek=coalesce(NEW.direct_deepseek,false);
      IF NEW.estimated_input IS NOT NULL THEN NEW.estimate_method='dispatch'; END IF;
      RETURN NEW;
    END $fn$;
    CREATE TRIGGER snapshot_provider_model BEFORE INSERT ON provider_usage FOR EACH ROW EXECUTE FUNCTION snapshot_provider_model();
    CREATE VIEW provider_public_estimates AS
      WITH estimate_basis AS (SELECT id,estimated_model,model_inferred,direct_deepseek,cache_read_tokens,
          estimated_input,estimated_output,estimate_method FROM provider_usage)
      SELECT * FROM (${publicEstimateProjection}) AS projection;
  `);
  },
};
