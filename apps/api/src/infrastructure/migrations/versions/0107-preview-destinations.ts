import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const previewDestinationsMigration: DatabaseMigration = {
  id: '0107_preview_destinations',
  description:
    'Reuse saved chart previews when appending to an existing conversation',
  async up(client) {
    await client.query(`
      ALTER TABLE direct_paipan_commits
        ADD COLUMN appended boolean NOT NULL DEFAULT false,
        DROP CONSTRAINT direct_paipan_commits_session_id_key;
      CREATE UNIQUE INDEX direct_paipan_new_session_idx
        ON direct_paipan_commits(session_id) WHERE NOT appended;
      CREATE INDEX direct_paipan_appended_idx ON direct_paipan_commits(session_id) WHERE appended;
    `);
  },
};
