-- A chart can be saved without creating a conversation. Revisions never
-- overwrite an earlier draw, even when a user asks for another reading.
CREATE TABLE charts (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill text NOT NULL,
  title text NOT NULL,
  source text NOT NULL CHECK (source IN ('manual','agent','pasted')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  archived_at timestamptz,
  temporary_session_id text,
  FOREIGN KEY(temporary_session_id,user_id) REFERENCES chat_sessions(id,user_id) ON DELETE CASCADE,
  UNIQUE(id,user_id)
);
CREATE INDEX charts_owner ON charts(user_id,created_at DESC,id) WHERE archived_at IS NULL;

CREATE TABLE chart_versions (
  id text PRIMARY KEY,
  chart_id text NOT NULL,
  user_id text NOT NULL,
  generation integer NOT NULL CHECK(generation >= 1),
  parent_id text,
  changed text[] NOT NULL DEFAULT '{}',
  input jsonb,
  result jsonb NOT NULL,
  output text NOT NULL,
  receipt jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,user_id),
  UNIQUE(id,chart_id,user_id),
  UNIQUE(chart_id,generation),
  CHECK ((generation = 1) = (parent_id IS NULL)),
  CHECK (id IS DISTINCT FROM parent_id),
  FOREIGN KEY (chart_id,user_id) REFERENCES charts(id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id,chart_id,user_id) REFERENCES chart_versions(id,chart_id,user_id)
);
CREATE INDEX chart_catalogue ON chart_versions(user_id,created_at DESC,id DESC);
CREATE FUNCTION protect_chart_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'A saved chart version is immutable'; END $$;
CREATE TRIGGER immutable_chart BEFORE UPDATE ON chart_versions
  FOR EACH ROW EXECUTE FUNCTION protect_chart_version();
ALTER TABLE messages ADD FOREIGN KEY (chart_version_id,user_id)
  REFERENCES chart_versions(id,user_id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE chart_bookmarks (
  owner_id text NOT NULL,
  version_id text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  note text NOT NULL DEFAULT '',
  revision int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id,version_id),
  FOREIGN KEY(version_id,owner_id) REFERENCES chart_versions(id,user_id) ON DELETE CASCADE
);
CREATE INDEX bookmarked_charts ON chart_bookmarks(owner_id,updated_at DESC);

-- A preview claim and the optional first conversation share one transaction.
CREATE TABLE chart_saves (
  preview_id uuid PRIMARY KEY,
  user_id text REFERENCES users(id) ON DELETE SET NULL,
  version_id text,
  destination text NOT NULL,
  session_id text,
  request_message_id text,
  result_message_id text,
  FOREIGN KEY(session_id,user_id) REFERENCES chat_sessions(id,user_id) ON DELETE SET NULL (session_id),
  FOREIGN KEY(request_message_id,session_id,user_id) REFERENCES messages(id,session_id,user_id) ON DELETE SET NULL (request_message_id),
  FOREIGN KEY(result_message_id,session_id,user_id) REFERENCES messages(id,session_id,user_id) ON DELETE SET NULL (result_message_id),
  FOREIGN KEY(version_id,user_id) REFERENCES chart_versions(id,user_id) ON DELETE SET NULL
);
