import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const platformSkillTrashMigration: DatabaseMigration = {
  id: '0111_platform_skill_trash',
  description: 'Separate owner withdrawals from historical author deletions',
  async up(db) {
    await db.query(`CREATE TABLE platform_skill_trash (
      skill_id text PRIMARY KEY REFERENCES user_custom_skills(id) ON DELETE CASCADE,
      trashed_at timestamptz NOT NULL DEFAULT clock_timestamp()
    )`);
  },
};
