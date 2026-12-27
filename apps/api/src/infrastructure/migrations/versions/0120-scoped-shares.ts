import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const scopedSharesMigration: DatabaseMigration = {
  id: '0120_scoped_shares',
  description: 'Freeze existing links and store expiring per-link share scopes',
  async up(db) {
    await db.query(`
ALTER TABLE chat_sessions ADD COLUMN share_through_sequence bigint;
UPDATE chat_sessions s SET share_through_sequence=COALESCE((SELECT MAX(session_sequence) FROM messages WHERE session_id=s.id AND account_id=s.account_id),0)
 WHERE share_token IS NOT NULL;
CREATE TABLE chat_shares(
 id text PRIMARY KEY, token_hash text NOT NULL UNIQUE,
 session_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 message_ids text[] NOT NULL, through_sequence bigint NOT NULL,
 snapshot jsonb NOT NULL, policy jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL
);
CREATE INDEX chat_share_scope ON chat_shares(session_id,owner_id);
CREATE INDEX chat_share_retention ON chat_shares(expires_at);
CREATE FUNCTION drop_archived_shares() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 DELETE FROM chat_shares WHERE session_id=NEW.id;
 NEW.share_token=NULL;
 RETURN NEW;
END $f$;
CREATE TRIGGER chat_archive_shares BEFORE UPDATE OF deleted_at ON chat_sessions
 FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION drop_archived_shares();
CREATE FUNCTION drop_removed_shares() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 DELETE FROM chat_shares WHERE session_id=OLD.session_id AND OLD.id=ANY(message_ids);
 RETURN NULL;
END $f$;
CREATE TRIGGER chat_removed_shares AFTER UPDATE OF deleted_at ON messages
 FOR EACH ROW WHEN (NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION drop_removed_shares();
CREATE TRIGGER chat_deleted_shares AFTER DELETE ON messages FOR EACH ROW EXECUTE FUNCTION drop_removed_shares();
`);
  },
};
