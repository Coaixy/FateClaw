import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const chatSubmissionsMigration: DatabaseMigration = {
  id: '0108_chat_submissions',
  description:
    'Reserve an owner-scoped submission before billing and model dispatch',
  async up(db) {
    await db.query(`
     CREATE TABLE chat_submissions(
       user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
       submission_id uuid NOT NULL,
       session_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
       request_id text UNIQUE NOT NULL,
       input_hash text NOT NULL,
       accepted boolean NOT NULL DEFAULT false,
       created_at timestamptz NOT NULL DEFAULT now(),
       PRIMARY KEY(user_id,submission_id)
     );
     CREATE INDEX chat_submission_session ON chat_submissions(session_id);
   `);
  },
};
