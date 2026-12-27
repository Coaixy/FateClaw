import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const sharedTurnsMigration: DatabaseMigration = {
  id: '0116_shared_turns',
  description:
    'Durable conversation scheduling, execution fencing, cost snapshots and reply sequencing',
  async up(db) {
    await db.query(`
   ALTER TABLE agent_requests
     ADD COLUMN engine text NOT NULL DEFAULT 'legacy',
     ADD COLUMN execution_epoch integer NOT NULL DEFAULT 0,
     ADD COLUMN started_at timestamptz,
     ADD COLUMN first_attempt_at timestamptz,
     ADD COLUMN outcome text,
     ADD COLUMN decision jsonb NOT NULL DEFAULT '{}',
     ADD COLUMN metrics jsonb NOT NULL DEFAULT '{}';
   CREATE UNIQUE INDEX shared_session_writer ON agent_requests(session_id)
     WHERE engine='shared' AND state IN ('queued','dispatched','running','result_ready');
   CREATE INDEX shared_ready_order ON agent_requests(created_at,request_id)
     WHERE engine='shared' AND state='queued';
   CREATE INDEX shared_owner_work ON agent_requests(owner_user_id,state)
     WHERE engine='shared' AND state IN ('queued','running','result_ready');
   CREATE INDEX shared_lease_deadline ON agent_requests(lease_until) WHERE engine='shared' AND state IN ('running','result_ready');
   ALTER TABLE provider_usage
     ADD COLUMN attempt_status text NOT NULL DEFAULT 'completed',
     ADD COLUMN model_revision int,
     ADD COLUMN execution_epoch int,
     ADD COLUMN finished_at timestamptz,
     ADD COLUMN first_content_ms integer,
     ADD COLUMN max_cost numeric NOT NULL DEFAULT 0,
     ADD COLUMN failure_code text;
   CREATE INDEX live_provider_attempts ON provider_usage(model_id,created_at) WHERE attempt_status='dispatching';
   CREATE TABLE turn_commitments(
     request_id text PRIMARY KEY REFERENCES agent_requests(request_id) ON DELETE CASCADE,
     user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     held numeric NOT NULL CHECK(held>=0),
     updated_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX turn_commitments_owner ON turn_commitments(user_id);
   CREATE TABLE conversation_summaries (
     session_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
     audience text NOT NULL, generation integer NOT NULL,
     covered_message_id text NOT NULL,source_digest text NOT NULL,
     content text NOT NULL,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     PRIMARY KEY(session_id,audience,generation)
   );
   CREATE TABLE turn_questions(
     request_id text PRIMARY KEY REFERENCES agent_requests(request_id) ON DELETE CASCADE,
     session_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
     message_id text NOT NULL,
     generation integer NOT NULL,
     answered_by text UNIQUE,created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX turn_questions_session ON turn_questions(session_id,created_at DESC);
   CREATE TABLE turn_steps(
     request_id text NOT NULL REFERENCES agent_requests(request_id) ON DELETE CASCADE,
     execution_epoch integer NOT NULL,
     step_no integer NOT NULL, event jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     PRIMARY KEY(request_id,execution_epoch,step_no)
   );
   CREATE TABLE conversation_actions(
     request_id text NOT NULL REFERENCES agent_requests(request_id) ON DELETE CASCADE,
     action_id text NOT NULL,kind text NOT NULL, fingerprint text NOT NULL, result_id text,
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     PRIMARY KEY(request_id,action_id)
   );
   CREATE INDEX chat_session_history_window ON messages(session_id,timestamp DESC,id DESC)
    WHERE deleted_at IS NULL AND (NOT is_bot_message OR metadata->>'kind'='final');
  `);
  },
};
