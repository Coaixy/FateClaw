CREATE TABLE chat_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  temporary boolean NOT NULL DEFAULT false,
  last_sequence bigint NOT NULL DEFAULT 0 CHECK (last_sequence >= 0),
  memory_context_generation integer NOT NULL DEFAULT 0,
  memory_learning_enabled boolean NOT NULL DEFAULT true,
  memory_learning_revision integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  UNIQUE(id,user_id)
);
CREATE INDEX chat_history ON chat_sessions(user_id,updated_at DESC,id DESC) WHERE deleted_at IS NULL;
CREATE INDEX chat_archived ON chat_sessions(user_id,deleted_at DESC,id DESC) WHERE deleted_at IS NOT NULL;

CREATE TABLE messages (
  id text PRIMARY KEY,
  user_id text NOT NULL,
  session_id text NOT NULL,
  session_sequence bigint NOT NULL,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  chart_version_id text,
  artifacts jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(artifacts)='array'),
  metadata jsonb,
  "timestamp" timestamptz NOT NULL DEFAULT clock_timestamp(),
  deleted_at timestamptz,
  FOREIGN KEY (session_id,user_id) REFERENCES chat_sessions(id,user_id) ON DELETE CASCADE,
  UNIQUE (session_id,session_sequence),
  UNIQUE (id,session_id,user_id)
);
CREATE INDEX messages_owner_time ON messages(user_id,"timestamp" DESC,id) WHERE deleted_at IS NULL;
CREATE INDEX messages_visible ON messages(session_id,session_sequence DESC) WHERE deleted_at IS NULL;
CREATE INDEX messages_chart ON messages(chart_version_id) WHERE chart_version_id IS NOT NULL;
CREATE INDEX messages_origin ON messages(session_id,(metadata->>'request_id'));

CREATE FUNCTION assign_message_position() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE chat_sessions SET last_sequence=last_sequence+1
    WHERE id=NEW.session_id AND user_id=NEW.user_id RETURNING last_sequence INTO NEW.session_sequence;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown conversation owner' USING ERRCODE = '23503'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER message_position BEFORE INSERT ON messages
  FOR EACH ROW EXECUTE FUNCTION assign_message_position();

CREATE TABLE chat_shares (
  id text NOT NULL,
  token_hash text NOT NULL,
  session_id text NOT NULL,
  owner_id text NOT NULL,
  message_ids text[] NOT NULL,
  through_sequence bigint NOT NULL,
  snapshot jsonb NOT NULL,
  policy jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT chat_shares_token_hash_key UNIQUE (token_hash)
);
CREATE INDEX chat_share_retention ON chat_shares (expires_at);
CREATE INDEX chat_share_scope ON chat_shares (session_id, owner_id);

CREATE TABLE reading_matters (
  request_id text NOT NULL,
  owner_id text NOT NULL,
  title text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (request_id)
);
CREATE INDEX recent_matters ON reading_matters (owner_id, updated_at DESC);

CREATE TABLE reading_updates (
  request_id text NOT NULL,
  id text NOT NULL,
  content text NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (request_id, id)
);
