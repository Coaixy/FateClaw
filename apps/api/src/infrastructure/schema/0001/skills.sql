CREATE TABLE skill_global_config (
  skill_name text NOT NULL,
  globally_enabled boolean DEFAULT true NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  updated_by text,
  PRIMARY KEY (skill_name)
);

CREATE TABLE site_skills (
  id text PRIMARY KEY,
  current_revision_id text NOT NULL,
  released_revision_id text,
  generation uuid,
  scope text NOT NULL DEFAULT '',
  priority integer NOT NULL DEFAULT 50 CHECK(priority BETWEEN 0 AND 100),
  routing_revision integer NOT NULL DEFAULT 0,
  chart text NOT NULL DEFAULT '',
  aliases text[] NOT NULL DEFAULT '{}',
  is_default boolean NOT NULL DEFAULT false,
  trashed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT is_default OR chart<>''),
  CHECK ((released_revision_id IS NULL) = (generation IS NULL)),
  CHECK (trashed_at IS NULL OR released_revision_id IS NULL)
);
CREATE UNIQUE INDEX unique_default_interpretation ON site_skills(chart) WHERE is_default;

CREATE TABLE skill_revisions (
  id text NOT NULL,
  skill_id text NOT NULL,
  skill_name text NOT NULL,
  description text NOT NULL,
  format_version integer NOT NULL,
  checksum text NOT NULL,
  files jsonb NOT NULL,
  content_length integer NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT skill_revisions_skill_id_id_key UNIQUE (skill_id, id),
  CONSTRAINT skill_revisions_check CHECK (((format_version <> 1) OR (files @> '[{"path": "SKILL.md"}]'::jsonb))),
  CONSTRAINT skill_revisions_checksum_check CHECK ((checksum ~ '^[a-f0-9]{64}$'::text)),
  CONSTRAINT skill_revisions_content_length_check CHECK ((content_length >= 0)),
  CONSTRAINT skill_revisions_files_check CHECK ((jsonb_typeof(files) = 'array'::text)),
  CONSTRAINT skill_revisions_format_version_check CHECK ((format_version > 0))
);

CREATE TABLE skill_reference_index (
  revision_id text NOT NULL,
  path text NOT NULL,
  title text NOT NULL,
  headings text NOT NULL,
  characters integer NOT NULL,
  PRIMARY KEY (revision_id, path)
);

CREATE TABLE skill_reads (
  request_id text NOT NULL,
  skill_id text NOT NULL,
  revision_id text NOT NULL,
  name text NOT NULL,
  path text NOT NULL,
  operation text NOT NULL,
  read_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (request_id, skill_id, revision_id, path, operation)
);
CREATE INDEX agent_skill_usage ON skill_reads (skill_id, read_at DESC, request_id);
