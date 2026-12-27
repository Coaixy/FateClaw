import type { DatabaseMigration } from '#infrastructure/migrations/types';
export const qualityReviewsMigration: DatabaseMigration = {
  id: '0126_quality_reviews',
  description: 'Seven fixed chart samples and explicit manual review status',
  async up(db) {
    await db.query(`
CREATE TABLE reading_quality_samples(
 id text PRIMARY KEY,skill text NOT NULL,fixture jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE reading_quality_reviews(
 sample_id text PRIMARY KEY REFERENCES reading_quality_samples(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','needs_fix','not_reviewed')),
 reviewer text,notes text NOT NULL DEFAULT '',fact_error boolean,repeat_question boolean,
 reviewed_at timestamptz
);
INSERT INTO reading_quality_samples(id,skill,fixture,created_at) VALUES
 ('quality-iching','iching-paipan','{"label":"六爻固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00'),
 ('quality-jingzhan','jingzhan-paipan','{"label":"经占固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00'),
 ('quality-qimen','qimen-paipan','{"label":"奇门遁甲固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00'),
 ('quality-bazi','bazi-paipan','{"label":"八字固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00'),
 ('quality-ziwei','ziwei-paipan','{"label":"紫微斗数固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00'),
 ('quality-liuren','liuren-paipan','{"label":"大六壬固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00'),
 ('quality-meihua','meihua-paipan','{"label":"梅花易数固定样例","manual":true}',TIMESTAMPTZ '2026-01-01 00:00:00+00');
INSERT INTO reading_quality_reviews(sample_id) SELECT id FROM reading_quality_samples;
`);
  },
};
