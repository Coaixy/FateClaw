CREATE TABLE turns (
  request_id text PRIMARY KEY,
  owner_user_id text NOT NULL,
  session_id text NOT NULL,
  submission_id uuid,
  input_hash text,
  user_message_id text NOT NULL,
  final_message_id text UNIQUE,
  delivered_at timestamptz,
  execution_id text NOT NULL,
  execution_epoch integer NOT NULL DEFAULT 0,
  state text NOT NULL CHECK (state IN ('queued','running','result_ready','completed')),
  input jsonb NOT NULL,
  runtime jsonb NOT NULL CHECK (NOT (runtime ? 'apiKey' OR runtime ? 'secret')),
  memory_scope jsonb NOT NULL,
  decision jsonb NOT NULL DEFAULT '{}',
  metrics jsonb NOT NULL DEFAULT '{}',
  outcome text,
  result jsonb,
  lease_owner text,
  lease_until timestamptz,
  deadline_at timestamptz NOT NULL,
  cancel_requested_at timestamptz,
  started_at timestamptz,
  first_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_user_id,submission_id),
  UNIQUE(request_id,owner_user_id),
  CHECK ((submission_id IS NULL) = (input_hash IS NULL)),
  CHECK ((state='completed') = (delivered_at IS NOT NULL AND final_message_id IS NOT NULL)),
  FOREIGN KEY(session_id,owner_user_id) REFERENCES chat_sessions(id,user_id) ON DELETE CASCADE,
  FOREIGN KEY(user_message_id,session_id,owner_user_id) REFERENCES messages(id,session_id,user_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(final_message_id,session_id,owner_user_id) REFERENCES messages(id,session_id,user_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX turn_writer ON turns(session_id) WHERE state <> 'completed';
CREATE INDEX turns_queue ON turns(created_at,request_id) WHERE state='queued';
CREATE INDEX turns_lease ON turns(lease_until) WHERE state IN ('running','result_ready');
CREATE INDEX turns_owner ON turns(owner_user_id,created_at DESC);
CREATE INDEX turn_history ON turns(session_id,created_at DESC) WHERE state='completed';
CREATE INDEX turns_chart ON turns((decision->>'chart'),created_at DESC);
CREATE INDEX turn_routes ON turns USING gin ((decision->'matched'));

CREATE TABLE turn_charts (
  request_id text NOT NULL,
  user_id text NOT NULL,
  version_id text NOT NULL,
  position integer NOT NULL CHECK(position>0),
  origin text NOT NULL CHECK(origin IN ('selected','current','created','pasted')),
  PRIMARY KEY (request_id,version_id),
  UNIQUE (request_id,position),
  FOREIGN KEY(request_id,user_id) REFERENCES turns(request_id,owner_user_id) ON DELETE CASCADE,
  FOREIGN KEY(version_id,user_id) REFERENCES chart_versions(id,user_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX readings_for_chart ON turn_charts(version_id,request_id);

CREATE TABLE turn_questions (
  request_id text PRIMARY KEY REFERENCES turns(request_id) ON DELETE CASCADE,
  answered_by text UNIQUE REFERENCES turns(request_id) DEFERRABLE INITIALLY DEFERRED,
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  expires_at timestamptz NOT NULL,
  CHECK (answered_by IS DISTINCT FROM request_id)
);

CREATE TABLE turn_steps (
  request_id text NOT NULL,
  execution_epoch integer NOT NULL,
  step_no integer NOT NULL,
  event jsonb NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (request_id, execution_epoch, step_no)
);

CREATE TABLE turn_actions (
  request_id text NOT NULL,
  action_id text NOT NULL,
  kind text NOT NULL,
  fingerprint text NOT NULL,
  result_id text,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (request_id, action_id)
);
CREATE INDEX turn_actions_category ON turn_actions (kind, created_at DESC);

CREATE TABLE turn_logs (
  id text PRIMARY KEY,
  request_id text NOT NULL UNIQUE,
  user_id text NOT NULL,
  FOREIGN KEY (request_id,user_id) REFERENCES turns(request_id,owner_user_id) ON DELETE CASCADE,
  usage jsonb,
  model text,
  provider text,
  tool_call_count integer NOT NULL DEFAULT 0,
  charge_waived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX turn_log_date ON turn_logs(created_at DESC,id DESC);
