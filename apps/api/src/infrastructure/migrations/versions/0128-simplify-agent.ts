import type { DatabaseMigration } from '#infrastructure/migrations/types';

export const simplifyAgentMigration: DatabaseMigration = {
  id: '0128_simplify_agent',
  description:
    'Remove editable assistant profiles, site releases and manual quality reviews',
  async up(db) {
    await db.query(`
      DROP INDEX shared_release_requests;
      DROP TABLE reading_quality_reviews, reading_quality_samples,
                 site_releases, agent_publications, agent_profiles;
    `);
  },
};
