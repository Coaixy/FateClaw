CREATE TABLE model_nodes (
  id text PRIMARY KEY,
  model_key text UNIQUE NOT NULL,
  pi_api text NOT NULL,
  auth_mode text NOT NULL,
  display_name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  base_url text,
  model_name text NOT NULL,
  context_window_tokens integer CHECK (context_window_tokens>0),
  weight integer NOT NULL DEFAULT 1 CHECK(weight BETWEEN 1 AND 1000),
  revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
  failure_count integer NOT NULL DEFAULT 0 CHECK(failure_count>=0),
  health_generation integer NOT NULL DEFAULT 0,
  cooldown_until timestamptz,
  probe_token text,
  probe_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((pi_api IN ('openai-completions','openai-responses') AND auth_mode='openai_api_key')
    OR (pi_api='anthropic-messages' AND auth_mode IN ('anthropic_api_key','claude_code_oauth_token'))
    OR (pi_api='google-generative-ai' AND auth_mode='gemini_api_key'))
);

CREATE TABLE model_credentials (
  model_id text PRIMARY KEY REFERENCES model_nodes(id) ON DELETE CASCADE,
  secret_value text NOT NULL CHECK(length(btrim(secret_value))>0),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE model_service (
  id text NOT NULL,
  public_model_id text NOT NULL,
  model_key text NOT NULL,
  display_name text NOT NULL,
  thinking_level text DEFAULT 'medium'::text NOT NULL,
  input_token_price_per_million_coins integer DEFAULT 0 NOT NULL,
  output_token_price_per_million_coins integer DEFAULT 0 NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  primary_node_id text,
  enabled boolean DEFAULT true NOT NULL,
  revision integer DEFAULT 1 NOT NULL,
  CHECK (id='default'),
  PRIMARY KEY (id),
  CONSTRAINT model_service_input_token_price_per_millio_check CHECK ((input_token_price_per_million_coins >= 0)),
  CONSTRAINT model_service_output_token_price_per_milli_check CHECK ((output_token_price_per_million_coins >= 0))
);

CREATE TABLE provider_rates (
  model_id text NOT NULL,
  input_rate numeric(16,6) NOT NULL,
  output_rate numeric(16,6) NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (model_id),
  CONSTRAINT provider_rates_input_rate_check CHECK ((input_rate >= (0)::numeric)),
  CONSTRAINT provider_rates_output_rate_check CHECK ((output_rate >= (0)::numeric))
);

CREATE TABLE model_calls (
  id text NOT NULL,
  model_id text NOT NULL,
  request_id text,
  purpose text NOT NULL,
  input_tokens bigint NOT NULL,
  output_tokens bigint NOT NULL,
  usage_known boolean NOT NULL,
  input_rate numeric(16,6),
  output_rate numeric(16,6),
  cost numeric GENERATED ALWAYS AS (CASE
    WHEN usage_known THEN ((((input_tokens)::numeric * input_rate) + ((output_tokens)::numeric * output_rate)) / (1000000)::numeric)
    ELSE NULL::numeric
END) STORED,
  created_at timestamptz DEFAULT now() NOT NULL,
  attempt_status text DEFAULT 'completed'::text NOT NULL,
  model_revision integer,
  execution_epoch integer,
  finished_at timestamptz,
  first_content_ms integer,
  max_cost numeric DEFAULT 0 NOT NULL,
  failure_code text,
  estimated_model text,
  direct_deepseek boolean DEFAULT false NOT NULL,
  cache_read_tokens bigint,
  estimated_input bigint,
  estimated_output bigint,
  estimate_method text,
  PRIMARY KEY (id),
  CONSTRAINT model_calls_cache_read_tokens_check CHECK ((cache_read_tokens >= 0)),
  CONSTRAINT model_calls_estimated_input_check CHECK ((estimated_input >= 0)),
  CONSTRAINT model_calls_estimated_output_check CHECK ((estimated_output >= 0)),
  CONSTRAINT model_calls_input_tokens_check CHECK ((input_tokens >= 0)),
  CONSTRAINT model_calls_output_tokens_check CHECK ((output_tokens >= 0))
);
CREATE INDEX live_provider_attempts ON model_calls (model_id, created_at) WHERE (attempt_status = 'dispatching'::text);
CREATE INDEX provider_ledger_status ON model_calls (attempt_status, created_at DESC);
CREATE INDEX model_calls_date ON model_calls (created_at);
CREATE INDEX model_calls_request ON model_calls (request_id) WHERE (request_id IS NOT NULL);
CREATE INDEX recent_chat_attempts ON model_calls (request_id, execution_epoch, created_at) WHERE (purpose = 'chat'::text);

CREATE TABLE provider_cost_evidence (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  batch_id uuid NOT NULL,
  usage_id text NOT NULL,
  kind text NOT NULL,
  input_value numeric(20,6) NOT NULL,
  output_value numeric(20,6) NOT NULL,
  evidence_ref text NOT NULL,
  model_id text NOT NULL,
  model_revision integer,
  valid_from timestamptz,
  valid_until timestamptz,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  withdrawn_at timestamptz,
  withdrawal_reason text,
  PRIMARY KEY (id),
  CONSTRAINT provider_cost_evidence_check CHECK ((((valid_from IS NULL) AND (valid_until IS NULL)) OR ((kind = 'rate'::text) AND (model_revision IS NOT NULL) AND (valid_from IS NOT NULL) AND (valid_until > valid_from) AND (valid_until IS NOT NULL)))),
  CONSTRAINT provider_cost_evidence_check1 CHECK (((kind <> 'usage'::text) OR ((trunc(input_value) = input_value) AND (trunc(output_value) = output_value)))),
  CONSTRAINT provider_cost_evidence_evidence_ref_check CHECK (((length(btrim(evidence_ref)) >= 1) AND (length(btrim(evidence_ref)) <= 120))),
  CONSTRAINT provider_cost_evidence_input_value_check CHECK ((input_value >= (0)::numeric)),
  CONSTRAINT provider_cost_evidence_kind_check CHECK ((kind = ANY (ARRAY['usage'::text, 'rate'::text]))),
  CONSTRAINT provider_cost_evidence_output_value_check CHECK ((output_value >= (0)::numeric))
);
CREATE INDEX cost_evidence_batch ON provider_cost_evidence (batch_id);
CREATE UNIQUE INDEX one_cost_evidence ON provider_cost_evidence (usage_id, kind) WHERE (withdrawn_at IS NULL);
CREATE UNIQUE INDEX unique_usage_receipt ON provider_cost_evidence (model_id, evidence_ref) WHERE ((kind = 'usage'::text) AND (withdrawn_at IS NULL));

CREATE TABLE ai_service_status_checks (
  checked_at timestamptz NOT NULL,
  status text NOT NULL,
  latency_ms integer,
  PRIMARY KEY (checked_at),
  CONSTRAINT ai_service_status_checks_check CHECK ((((status = 'operational'::text) AND (latency_ms >= 0) AND (latency_ms IS NOT NULL)) OR ((status <> 'operational'::text) AND (latency_ms IS NULL)))),
  CONSTRAINT ai_service_status_checks_status_check CHECK ((status = ANY (ARRAY['operational'::text, 'unavailable'::text, 'unknown'::text])))
);

CREATE TABLE ai_service_status_schedule (
  id text PRIMARY KEY CHECK(id='official'),
  next_check_at timestamptz NOT NULL DEFAULT 'epoch',
  lease_token uuid,
  lease_until timestamptz
);
INSERT INTO ai_service_status_schedule (id) VALUES ('official');
INSERT INTO model_service (id,public_model_id,model_key,display_name) VALUES ('default','official-model-pool','official','官方模型池');
