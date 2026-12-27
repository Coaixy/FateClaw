import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const chartBookmarksMigration: DatabaseMigration = {
  id: '0122_chart_bookmarks',
  description:
    'Owner-only bookmarks and searchable notes for immutable chart messages',
  async up(db) {
    await db.query(`
CREATE TABLE chart_bookmarks(
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 session_id text NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
 account_id text NOT NULL,message_id text NOT NULL,
 tags text[] NOT NULL,note text NOT NULL,revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,session_id,message_id),
 FOREIGN KEY(message_id,account_id) REFERENCES messages(id,account_id) ON DELETE CASCADE
);
CREATE INDEX bookmarked_charts ON chart_bookmarks(owner_id,updated_at DESC);
CREATE FUNCTION drop_removed_bookmarks() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 DELETE FROM chart_bookmarks WHERE session_id=OLD.session_id AND message_id=OLD.id AND account_id=OLD.account_id;
 RETURN NULL;
END $f$;
CREATE TRIGGER chart_message_removed AFTER UPDATE OF deleted_at ON messages FOR EACH ROW WHEN(NEW.deleted_at IS NOT NULL) EXECUTE FUNCTION drop_removed_bookmarks();
`);
  },
};
