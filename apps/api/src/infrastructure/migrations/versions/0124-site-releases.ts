import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const siteReleasesMigration: DatabaseMigration = {
  id: '0124_site_releases',
  description:
    'Track atomic owner releases of profile, skill revisions, routes and pool policies',
  async up(db) {
    await db.query(`
CREATE TABLE site_releases(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 100),
 restored_from uuid REFERENCES site_releases(id),
 profile_revision integer NOT NULL REFERENCES agent_profiles(revision),
 model_revision integer NOT NULL,
 state_key text NOT NULL UNIQUE,
 snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX site_releases_newest ON site_releases(created_at DESC);
CREATE INDEX shared_release_requests ON agent_requests((decision->>'release')) WHERE engine='shared' AND decision ? 'release';
`);
  },
};
