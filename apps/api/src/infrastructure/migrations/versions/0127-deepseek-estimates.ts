import type { DatabaseMigration } from '#infrastructure/migrations/types';
import {
  legacyEstimateBasis,
  publicEstimateProjection,
} from '#modules/billing/deepseek-estimate-sql';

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
