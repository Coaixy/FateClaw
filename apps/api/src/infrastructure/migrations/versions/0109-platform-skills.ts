import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const platformSkillsMigration: DatabaseMigration = {
  id: '0109_platform_skill_releases',
  description:
    'Pin owner-approved knowledge revisions for chat, leaving existing skills and subscriptions untouched',
  async up(db) {
    // No implicit publication of old private, shared or subscribed content.
    await db.query(`
      CREATE TABLE platform_skill_releases (
        skill_id text PRIMARY KEY,
        revision_id text NOT NULL,
        dir_name text NOT NULL UNIQUE,
        skill_name text NOT NULL,
        description text NOT NULL,
        released_at timestamptz NOT NULL DEFAULT NOW(),
        FOREIGN KEY (skill_id,revision_id)
          REFERENCES skill_content_revisions(skill_id,id) ON DELETE CASCADE
      )
    `);
  },
};
