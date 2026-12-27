import type { DatabaseMigration } from '#infrastructure/migrations/types';

// A site skill has no consumer account and cannot be included in user shares.
// Keep the existing immutable revision store and all historical ownership.
export const siteSkillDraftsMigration: DatabaseMigration = {
  id: '0110_site_skill_drafts',
  description:
    'Store owner-authored skills independently of individual user accounts',
  async up(db) {
    await db.query(`
      ALTER TABLE user_custom_skills ALTER COLUMN user_id DROP NOT NULL;
      ALTER TABLE user_custom_skills ADD CONSTRAINT site_skill_private CHECK (
        user_id IS NOT NULL OR (visibility='private' AND share_token IS NULL AND NOT enabled)
      );
      CREATE UNIQUE INDEX site_skill_directory ON user_custom_skills(dir_name)
        WHERE user_id IS NULL AND deleted_at IS NULL;
    `);
  },
};
