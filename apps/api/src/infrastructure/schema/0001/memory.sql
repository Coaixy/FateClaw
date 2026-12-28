CREATE TABLE memory_control (
  id text NOT NULL,
  enabled boolean NOT NULL,
  revision integer NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT memory_control_id_check CHECK ((id = 'default'::text)),
  CONSTRAINT memory_control_revision_check CHECK ((revision > 0))
);

INSERT INTO memory_control(id,enabled,revision) VALUES('default',true,1);
CREATE TABLE memory_settings (
  owner_user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  epoch integer NOT NULL DEFAULT 1 CHECK(epoch>0),
  revision integer NOT NULL DEFAULT 1,
  learning_enabled boolean NOT NULL DEFAULT false,
  recall_enabled boolean NOT NULL DEFAULT false,
  chat_editing_enabled boolean NOT NULL DEFAULT false,
  cleared_at timestamptz,
  last_job_claimed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX memory_scheduling ON memory_settings(last_job_claimed_at,owner_user_id);
CREATE TABLE subjects (
  id text PRIMARY KEY,
  owner_user_id text NOT NULL REFERENCES memory_settings(owner_user_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('self','other','unresolved')),
  name text NOT NULL,
  aliases jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  UNIQUE(id, owner_user_id)
);
CREATE UNIQUE INDEX one_self ON subjects(owner_user_id) WHERE kind='self';

CREATE TABLE memory_sources (
  id text NOT NULL,
  owner_user_id text NOT NULL,
  subject_id text NOT NULL,
  source_kind text NOT NULL,
  source_role text NOT NULL,
  source_ref text NOT NULL,
  manual_content text,
  message_id text,
  session_id text,
  revision integer DEFAULT 1 NOT NULL,
  content_hash text NOT NULL,
  source_sequence bigint GENERATED ALWAYS AS IDENTITY,
  observed_at timestamptz NOT NULL,
  epoch integer NOT NULL,
  learning_enabled boolean NOT NULL,
  identity_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
  excluded_at timestamptz,
  extracted_revision integer DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id),
  UNIQUE(id,owner_user_id),
  CHECK ((source_kind = 'message') = (message_id IS NOT NULL AND session_id IS NOT NULL)),
  CHECK ((message_id IS NULL) = (session_id IS NULL)),
  CONSTRAINT memory_source_revision UNIQUE (owner_user_id, source_kind, source_ref, revision),
  CONSTRAINT memory_sources_source_sequence_key UNIQUE (source_sequence),
  CONSTRAINT memory_sources_source_kind_check CHECK ((source_kind = ANY (ARRAY['message'::text, 'profile'::text, 'manual'::text]))),
  CONSTRAINT memory_sources_source_role_check CHECK ((source_role = ANY (ARRAY['user'::text, 'assistant'::text, 'profile'::text, 'manual'::text])))
);
CREATE INDEX memory_sources_owner_ref ON memory_sources (owner_user_id, source_ref);
CREATE INDEX memory_sources_sequence ON memory_sources (owner_user_id, subject_id, source_sequence DESC) WHERE (excluded_at IS NULL);
CREATE INDEX memory_sources_session ON memory_sources (session_id) WHERE (session_id IS NOT NULL);
CREATE INDEX memory_sources_subject ON memory_sources (subject_id);

CREATE INDEX memory_messages ON memory_sources(message_id) WHERE message_id IS NOT NULL;
ALTER TABLE memory_sources ADD FOREIGN KEY (message_id,session_id,owner_user_id)
  REFERENCES messages(id,session_id,user_id) ON DELETE CASCADE;
ALTER TABLE memory_sources ADD FOREIGN KEY (subject_id,owner_user_id)
  REFERENCES subjects(id,owner_user_id) ON DELETE CASCADE;

CREATE TABLE memory_items (
  id text DEFAULT (gen_random_uuid())::text NOT NULL,
  family_id text NOT NULL,
  owner_user_id text NOT NULL,
  subject_id text NOT NULL,
  kind text NOT NULL,
  assertion_type text NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  fact_key text,
  status text DEFAULT 'active'::text NOT NULL,
  origin text NOT NULL,
  revision integer DEFAULT 1 NOT NULL,
  epoch integer NOT NULL,
  source_sequence bigint DEFAULT 0 NOT NULL,
  observed_at timestamptz NOT NULL,
  valid_from timestamptz,
  valid_to timestamptz,
  supersedes_id text,
  merged_into_id text,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  search_terms text[] DEFAULT '{}'::text[] NOT NULL,
  last_recalled_at timestamptz,
  PRIMARY KEY (id),
  UNIQUE(id,owner_user_id),
  CONSTRAINT memory_items_family_id_revision_key UNIQUE (family_id, revision),
  CONSTRAINT memory_items_assertion_type_check CHECK ((assertion_type = ANY (ARRAY['stated'::text, 'experience'::text, 'plan'::text, 'inferred'::text]))),
  CONSTRAINT memory_items_content_check CHECK (((length(content) >= 1) AND (length(content) <= 12000))),
  CONSTRAINT memory_items_kind_check CHECK ((kind = ANY (ARRAY['fact'::text, 'preference'::text, 'event'::text, 'plan'::text, 'decision'::text]))),
  CONSTRAINT memory_items_origin_check CHECK ((origin = ANY (ARRAY['automatic'::text, 'explicit'::text, 'manual'::text]))),
  CONSTRAINT memory_items_status_check CHECK ((status = ANY (ARRAY['active'::text, 'superseded'::text, 'disputed'::text, 'forgotten'::text])))
);
CREATE UNIQUE INDEX memory_items_active_fact ON memory_items (owner_user_id, subject_id, fact_key) WHERE ((status = 'active'::text) AND (fact_key IS NOT NULL));
CREATE UNIQUE INDEX memory_items_active_hash ON memory_items (owner_user_id, subject_id, content_hash) WHERE (status = 'active'::text);
CREATE INDEX memory_items_merged_into ON memory_items (merged_into_id) WHERE (merged_into_id IS NOT NULL);
CREATE INDEX memory_items_owner ON memory_items (owner_user_id, updated_at DESC, id);
CREATE INDEX memory_items_recent ON memory_items (owner_user_id, subject_id, observed_at DESC);
CREATE INDEX memory_items_subject ON memory_items (subject_id);
CREATE INDEX memory_items_supersedes ON memory_items (supersedes_id) WHERE (supersedes_id IS NOT NULL);

CREATE TABLE memory_evidence (
  id text DEFAULT (gen_random_uuid())::text NOT NULL,
  owner_user_id text NOT NULL,
  item_id text NOT NULL,
  source_id text NOT NULL,
  source_revision integer NOT NULL,
  source_hash text NOT NULL,
  quote text NOT NULL,
  quote_start integer,
  quote_end integer,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  revoked_at timestamptz,
  PRIMARY KEY (id),
  CONSTRAINT memory_evidence_item_id_source_id_source_revision_quote_sta_key UNIQUE NULLS NOT DISTINCT (item_id, source_id, source_revision, quote_start, quote_end)
);
CREATE INDEX memory_evidence_source ON memory_evidence (source_id);

CREATE TABLE memory_exclusions (
  id text DEFAULT (gen_random_uuid())::text NOT NULL,
  owner_user_id text NOT NULL,
  subject_id text,
  source_id text,
  source_ref text,
  source_hash text,
  family_id text,
  fact_key text,
  content_hash text,
  quote_start integer,
  quote_end integer,
  cutoff_sequence bigint NOT NULL,
  cutoff_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  persistent boolean DEFAULT false NOT NULL,
  reason text DEFAULT 'user_request'::text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX memory_exclusions_owner ON memory_exclusions (owner_user_id, subject_id);
CREATE INDEX memory_exclusions_source ON memory_exclusions (source_id) WHERE (source_id IS NOT NULL);
CREATE INDEX memory_exclusions_source_ref ON memory_exclusions (owner_user_id, source_ref) WHERE (source_ref IS NOT NULL);
CREATE INDEX memory_exclusions_subject ON memory_exclusions (subject_id) WHERE (subject_id IS NOT NULL);

CREATE TABLE memory_jobs (
  id text DEFAULT (gen_random_uuid())::text NOT NULL,
  owner_user_id text NOT NULL,
  subject_id text,
  source_id text,
  source_revision integer,
  request_id text,
  job_key text NOT NULL,
  kind text NOT NULL,
  event_type text NOT NULL,
  epoch integer NOT NULL,
  state text DEFAULT 'pending'::text NOT NULL,
  payload jsonb DEFAULT '{}'::jsonb NOT NULL,
  attempts integer DEFAULT 0 NOT NULL,
  lease_token text,
  lease_until timestamptz,
  next_attempt_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  processed_count integer DEFAULT 0 NOT NULL,
  total_count integer,
  error_code text,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id),
  UNIQUE(id,owner_user_id),
  CONSTRAINT memory_jobs_job_key_key UNIQUE (job_key),
  CONSTRAINT memory_jobs_kind_check CHECK ((kind = ANY (ARRAY['extract'::text, 'backfill'::text]))),
  CONSTRAINT memory_jobs_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'skipped'::text, 'cancelled'::text, 'paused'::text])))
);
CREATE INDEX memory_jobs_claim ON memory_jobs (next_attempt_at, created_at) WHERE (state = ANY (ARRAY['pending'::text, 'running'::text]));
CREATE INDEX memory_jobs_finished ON memory_jobs (updated_at) WHERE (state = ANY (ARRAY['succeeded'::text, 'skipped'::text, 'cancelled'::text, 'failed'::text]));
CREATE INDEX memory_jobs_owner ON memory_jobs (owner_user_id, created_at DESC);
CREATE INDEX memory_jobs_source ON memory_jobs (source_id) WHERE (source_id IS NOT NULL);
CREATE INDEX memory_jobs_subject ON memory_jobs (subject_id) WHERE (subject_id IS NOT NULL);

CREATE TABLE memory_index_entries (
  id text DEFAULT (gen_random_uuid())::text NOT NULL,
  owner_user_id text NOT NULL,
  subject_id text NOT NULL,
  object_kind text NOT NULL,
  object_id text NOT NULL,
  object_revision integer NOT NULL,
  chunk_start integer DEFAULT 0 NOT NULL,
  chunk_end integer,
  search_text text NOT NULL,
  observed_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT memory_index_entries_object_kind_object_id_object_revision__key UNIQUE (object_kind, object_id, object_revision, chunk_start),
  CONSTRAINT memory_index_entries_object_kind_check CHECK ((object_kind = ANY (ARRAY['item'::text, 'source'::text])))
);
CREATE INDEX memory_index_subject_kind ON memory_index_entries (owner_user_id, subject_id, object_kind);
CREATE INDEX memory_index_source_age ON memory_index_entries (observed_at) WHERE (object_kind = 'source'::text);
CREATE INDEX memory_index_subject ON memory_index_entries (subject_id);

CREATE TABLE memory_tool_results (
  owner_user_id text NOT NULL,
  request_id text NOT NULL,
  tool_call_id text NOT NULL,
  operation_hash text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (request_id, tool_call_id)
);
CREATE INDEX memory_tool_results_created ON memory_tool_results (created_at);

-- One shared daily ceiling. A reservation becomes its own usage receipt.
CREATE TABLE memory_daily_budgets (
  day date PRIMARY KEY,
  reserved_tokens bigint NOT NULL DEFAULT 0 CHECK (reserved_tokens>=0),
  used_tokens bigint NOT NULL DEFAULT 0 CHECK (used_tokens>=0),
  calls integer NOT NULL DEFAULT 0 CHECK (calls>=0)
);

CREATE TABLE memory_calls (
  id text PRIMARY KEY,
  job_id text,
  owner_user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lease_token text,
  day date NOT NULL REFERENCES memory_daily_budgets(day),
  purpose text NOT NULL,
  reserved_tokens bigint NOT NULL CHECK (reserved_tokens>0),
  deadline_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','settled')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  settled_at timestamptz,
  model_config_id text,
  model text,
  input_tokens integer CHECK (input_tokens>=0),
  output_tokens integer CHECK (output_tokens>=0),
  usage_known boolean,
  duration_ms integer CHECK (duration_ms>=0),
  CHECK ((state='pending' AND num_nonnulls(settled_at,model_config_id,model,input_tokens,output_tokens,usage_known,duration_ms)=0)
      OR (state='settled' AND num_nulls(settled_at,model_config_id,model,input_tokens,output_tokens,usage_known,duration_ms)=0)),
  FOREIGN KEY (job_id,owner_user_id) REFERENCES memory_jobs(id,owner_user_id) ON DELETE SET NULL (job_id)
);
CREATE INDEX memory_budget_deadline ON memory_calls(deadline_at,id) WHERE state='pending';
CREATE INDEX memory_call_jobs ON memory_calls(job_id) WHERE job_id IS NOT NULL;
CREATE INDEX memory_settled ON memory_calls(settled_at) WHERE state='settled';
