import { memoryFeedbackMigration } from '#infrastructure/migrations/versions/0113-memory-feedback';
import type pg from 'pg';
import { officialAgentMigration } from '#infrastructure/migrations/versions/0112-official-agent';

// Older module fixtures bootstrap only the handful of tables they exercise.
export async function installOfficialAgentFixture(client: pg.PoolClient) {
  await client.query(`
 CREATE TABLE IF NOT EXISTS platform_skill_trash(skill_id text);
 CREATE TABLE IF NOT EXISTS skill_global_config(skill_name text,globally_enabled boolean);
 CREATE TABLE IF NOT EXISTS user_custom_skills(id text primary key,deleted_at timestamptz,install_status text);
 CREATE TABLE IF NOT EXISTS platform_skill_releases(skill_id text, revision_id text, skill_name text, dir_name text,description text);
 CREATE TABLE IF NOT EXISTS skill_content_revisions(id text,skill_id text,checksum text);
 ALTER TABLE agent_requests ADD COLUMN IF NOT EXISTS input jsonb;
 `);
  await officialAgentMigration.up(client);
  await memoryFeedbackMigration.up(client);
  await client.query(`ALTER TABLE skill_routing ADD COLUMN chart text NOT NULL DEFAULT '',
    ADD COLUMN aliases text[] NOT NULL DEFAULT '{}',ADD COLUMN is_default boolean NOT NULL DEFAULT false;
    ALTER TABLE agent_requests ADD COLUMN IF NOT EXISTS lease_until timestamptz, ADD COLUMN IF NOT EXISTS engine text NOT NULL DEFAULT 'legacy';`);
}
