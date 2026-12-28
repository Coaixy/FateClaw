CREATE TABLE issues (
  id integer GENERATED ALWAYS AS IDENTITY NOT NULL,
  author_user_id text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  kind text NOT NULL,
  state text DEFAULT 'open'::text NOT NULL,
  close_reason text,
  labels text[] DEFAULT '{}'::text[] NOT NULL,
  locked boolean DEFAULT false NOT NULL,
  hidden boolean DEFAULT false NOT NULL,
  request_key uuid NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT issues_author_user_id_request_key_key UNIQUE (author_user_id, request_key),
  CONSTRAINT issues_body_check CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 10000))),
  CONSTRAINT issues_check CHECK ((((state = 'open'::text) AND (close_reason IS NULL)) OR ((state = 'closed'::text) AND (close_reason IS NOT NULL)))),
  CONSTRAINT issues_close_reason_check CHECK ((close_reason = ANY (ARRAY['resolved'::text, 'not_planned'::text, 'duplicate'::text]))),
  CONSTRAINT issues_kind_check CHECK ((kind = ANY (ARRAY['bug'::text, 'feature'::text]))),
  CONSTRAINT issues_labels_check CHECK (((labels <@ ARRAY['needs_info'::text, 'confirmed'::text, 'planned'::text, 'in_progress'::text]) AND (cardinality(labels) <= 4))),
  CONSTRAINT issues_state_check CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text]))),
  CONSTRAINT issues_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 120)))
);
CREATE INDEX issues_author_created ON issues (author_user_id, created_at DESC);
CREATE INDEX issues_public_updated ON issues (updated_at DESC, id DESC) WHERE (NOT hidden);

CREATE TABLE issue_participants (
  issue_id integer NOT NULL,
  user_id text NOT NULL,
  participant_number integer NOT NULL,
  read_entry_id integer DEFAULT 0 NOT NULL,
  PRIMARY KEY (issue_id, user_id),
  CONSTRAINT issue_participants_issue_id_participant_number_key UNIQUE (issue_id, participant_number),
  CONSTRAINT issue_participants_participant_number_check CHECK ((participant_number >= 0)),
  CONSTRAINT issue_participants_read_entry_id_check CHECK ((read_entry_id >= 0))
);
CREATE INDEX issue_participants_user ON issue_participants (user_id);

CREATE TABLE issue_entries (
  id integer GENERATED ALWAYS AS IDENTITY NOT NULL,
  issue_id integer NOT NULL,
  actor_kind text NOT NULL,
  actor_user_id text,
  type text NOT NULL,
  body text,
  close_reason text,
  hidden boolean DEFAULT false NOT NULL,
  request_key uuid,
  request_hash text,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT issue_entries_actor_user_id_request_key_key UNIQUE (actor_user_id, request_key),
  CONSTRAINT issue_entries_actor_kind_check CHECK ((actor_kind = ANY (ARRAY['user'::text, 'official'::text]))),
  CONSTRAINT issue_entries_check CHECK ((((actor_kind = 'user'::text) AND (actor_user_id IS NOT NULL)) OR ((actor_kind = 'official'::text) AND (actor_user_id IS NULL)))),
  CONSTRAINT issue_entries_check1 CHECK ((((type = 'comment'::text) AND (body IS NOT NULL) AND ((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 2000)) AND (request_key IS NOT NULL) AND (request_hash IS NOT NULL)) OR ((type <> 'comment'::text) AND (body IS NULL)))),
  CONSTRAINT issue_entries_close_reason_check CHECK ((close_reason = ANY (ARRAY['resolved'::text, 'not_planned'::text, 'duplicate'::text]))),
  CONSTRAINT issue_entries_type_check CHECK ((type = ANY (ARRAY['comment'::text, 'edited'::text, 'closed'::text, 'reopened'::text, 'labels_changed'::text, 'locked'::text, 'unlocked'::text])))
);
CREATE INDEX issue_entries_author_created ON issue_entries (actor_user_id, created_at DESC);
CREATE UNIQUE INDEX issue_entries_official_request ON issue_entries (request_key) WHERE (actor_kind = 'official'::text);
CREATE INDEX issue_entries_timeline ON issue_entries (issue_id, id);

CREATE TABLE issue_user_moderation (
  user_id text NOT NULL,
  muted boolean DEFAULT false NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (user_id)
);

CREATE TABLE popup_announcements (
  id uuid NOT NULL,
  title text NOT NULL,
  body_markdown text NOT NULL,
  status text NOT NULL,
  revision integer DEFAULT 1 NOT NULL,
  published_at timestamptz,
  created_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  PRIMARY KEY (id),
  CONSTRAINT popup_announcements_body_markdown_check CHECK (((char_length(btrim(body_markdown)) >= 1) AND (char_length(btrim(body_markdown)) <= 20000))),
  CONSTRAINT popup_announcements_check CHECK (((status <> 'published'::text) OR (published_at IS NOT NULL))),
  CONSTRAINT popup_announcements_revision_check CHECK ((revision > 0)),
  CONSTRAINT popup_announcements_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text, 'archived'::text]))),
  CONSTRAINT popup_announcements_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 120)))
);
CREATE INDEX idx_popup_announcements_published ON popup_announcements (published_at DESC, id) WHERE (status = 'published'::text);
CREATE INDEX idx_popup_announcements_updated ON popup_announcements (updated_at DESC, id);

CREATE TABLE announcement_polls (
  announcement_id uuid NOT NULL,
  question text NOT NULL,
  closes_at timestamptz,
  is_closed boolean DEFAULT false NOT NULL,
  allow_multiple boolean DEFAULT false NOT NULL,
  PRIMARY KEY (announcement_id),
  CONSTRAINT announcement_polls_question_check CHECK (((char_length(btrim(question)) >= 1) AND (char_length(btrim(question)) <= 200)))
);

CREATE TABLE announcement_poll_options (
  announcement_id uuid NOT NULL,
  id uuid NOT NULL,
  label text NOT NULL,
  position smallint NOT NULL,
  PRIMARY KEY (announcement_id, id),
  CONSTRAINT announcement_poll_options_announcement_id_label_key UNIQUE (announcement_id, label),
  CONSTRAINT announcement_poll_options_announcement_id_position_key UNIQUE (announcement_id, "position"),
  CONSTRAINT announcement_poll_options_label_check CHECK (((char_length(btrim(label)) >= 1) AND (char_length(btrim(label)) <= 120))),
  CONSTRAINT announcement_poll_options_position_check CHECK ((("position" >= 0) AND ("position" <= 9)))
);

CREATE TABLE announcement_poll_votes (
  announcement_id uuid NOT NULL,
  user_id text NOT NULL,
  option_id uuid NOT NULL,
  PRIMARY KEY (announcement_id, user_id, option_id)
);
CREATE INDEX idx_announcement_poll_votes_option ON announcement_poll_votes (announcement_id, option_id);
CREATE INDEX idx_announcement_poll_votes_user ON announcement_poll_votes (user_id);

CREATE TABLE ops_exception_followups (
  kind text NOT NULL,
  id text NOT NULL,
  status text DEFAULT 'open'::text NOT NULL,
  note text DEFAULT ''::text NOT NULL,
  assignee text,
  updated_at timestamptz DEFAULT clock_timestamp() NOT NULL,
  updated_by text,
  PRIMARY KEY (kind, id),
  CONSTRAINT ops_exception_followups_status_check CHECK ((status = ANY (ARRAY['open'::text, 'investigating'::text, 'resolved'::text, 'ignored'::text])))
);
CREATE INDEX ops_exception_status ON ops_exception_followups (status, updated_at DESC);

CREATE TABLE config_audit_logs (
  id text NOT NULL,
  actor_user_id text,
  action text NOT NULL,
  target_type text NOT NULL,
  target_key text NOT NULL,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz DEFAULT now() NOT NULL,
  PRIMARY KEY (id)
);
CREATE INDEX idx_config_audit_created_at ON config_audit_logs (created_at DESC);
