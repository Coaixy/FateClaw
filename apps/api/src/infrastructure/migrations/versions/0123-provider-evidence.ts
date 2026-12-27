import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const providerEvidenceMigration: DatabaseMigration = {
  id: '0123_provider_evidence',
  description:
    'Record verified supplier receipts and historical rates separately from billed usage',
  async up(db) {
    await db.query(`
CREATE TABLE provider_cost_evidence(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id uuid NOT NULL,
  usage_id text NOT NULL REFERENCES provider_usage(id),
  kind text NOT NULL CHECK(kind IN ('usage','rate')),
  input_value numeric(20,6) NOT NULL CHECK(input_value>=0),
  output_value numeric(20,6) NOT NULL CHECK(output_value>=0),
  evidence_ref text NOT NULL CHECK(length(btrim(evidence_ref)) BETWEEN 1 AND 120),
  model_id text NOT NULL, model_revision integer,
  valid_from timestamptz, valid_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  withdrawn_at timestamptz, withdrawal_reason text,
  CHECK((valid_from IS NULL AND valid_until IS NULL) OR
    (kind='rate' AND model_revision IS NOT NULL AND valid_from IS NOT NULL AND valid_until>valid_from AND valid_until IS NOT NULL)),
  CHECK(kind<>'usage' OR (trunc(input_value)=input_value AND trunc(output_value)=output_value))
);
CREATE UNIQUE INDEX one_cost_evidence ON provider_cost_evidence(usage_id,kind) WHERE withdrawn_at IS NULL;
CREATE UNIQUE INDEX unique_usage_receipt ON provider_cost_evidence(model_id,evidence_ref) WHERE kind='usage' AND withdrawn_at IS NULL;
CREATE INDEX cost_evidence_batch ON provider_cost_evidence(batch_id);
CREATE VIEW provider_cost_ledger AS
WITH corrected AS (
 SELECT u.id,u.request_id,u.model_id,u.model_revision,u.purpose,u.created_at,u.attempt_status,u.failure_code,
    u.usage_known OR t.id IS NOT NULL AS usage_known,
    CASE WHEN u.usage_known THEN u.input_tokens ELSE t.input_value::bigint END AS input_tokens,
    CASE WHEN u.usage_known THEN u.output_tokens ELSE t.output_value::bigint END AS output_tokens,
    coalesce(u.input_rate,r.input_value) AS input_rate,coalesce(u.output_rate,r.output_value) AS output_rate,
    t.batch_id AS usage_evidence,r.batch_id AS rate_evidence
 FROM provider_usage u
 LEFT JOIN provider_cost_evidence t ON t.usage_id=u.id AND t.kind='usage' AND t.withdrawn_at IS NULL
 LEFT JOIN provider_cost_evidence r ON r.usage_id=u.id AND r.kind='rate' AND r.withdrawn_at IS NULL
)
SELECT corrected.*, (input_tokens*input_rate+output_tokens*output_rate)/1000000 AS cost FROM corrected;
`);
  },
};
