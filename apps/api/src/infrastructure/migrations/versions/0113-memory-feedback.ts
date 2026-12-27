import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const memoryFeedbackMigration: DatabaseMigration = {
  id: '0113_memory_feedback',
  description: 'Measure actual recall coverage without copying memory contents',
  async up(db) {
    await db.query(
      'ALTER TABLE memory_items ADD COLUMN last_recalled_at timestamptz',
    );
  },
};
