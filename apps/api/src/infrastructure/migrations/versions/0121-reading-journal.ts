import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const readingJournalMigration: DatabaseMigration = {
  id: '0121_reading_journal',
  description:
    'Keep private pinned readings and outcome updates apart from the transcript',
  async up(db) {
    await db.query(`
CREATE TABLE reading_matters(
 request_id text PRIMARY KEY REFERENCES agent_requests(request_id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
 question_id text NOT NULL,reply_id text NOT NULL,title text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX recent_matters ON reading_matters(owner_id,updated_at DESC);
CREATE INDEX matter_messages ON reading_matters(session_id);
CREATE TABLE reading_updates(
 request_id text NOT NULL REFERENCES reading_matters(request_id) ON DELETE CASCADE,
 id text NOT NULL,content text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(request_id,id)
);
CREATE FUNCTION drop_removed_matters() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 DELETE FROM reading_matters WHERE session_id=OLD.session_id AND (reply_id=OLD.id OR question_id=OLD.id);
 RETURN NULL;
END $f$;
CREATE TRIGGER matter_message_removed AFTER UPDATE OF deleted_at ON messages FOR EACH ROW WHEN(NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION drop_removed_matters();
CREATE TRIGGER matter_message_deleted AFTER DELETE ON messages FOR EACH ROW EXECUTE FUNCTION drop_removed_matters();
`);
  },
};
