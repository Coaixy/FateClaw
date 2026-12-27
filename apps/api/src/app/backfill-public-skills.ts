import pg from 'pg';
import { importLegacySkillContent } from '#modules/skills/legacy-skill-import';

// Offline upgrade only. Never load the application's default DATABASE_URL.
const connectionString = process.env.SKILL_BACKFILL_DATABASE_URL;
const ids = [
  ...new Set(
    process.argv
      .slice(2)
      .map((id) => id.trim())
      .filter(Boolean),
  ),
];
if (!connectionString || !ids.length) {
  console.error('请指定 SKILL_BACKFILL_DATABASE_URL 和需要补录的公开技能 ID。');
  process.exitCode = 2;
} else {
  const db = new pg.Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 5000,
  });
  try {
    const result = await importLegacySkillContent(db, ids);
    const skipped =
      ids.length -
      result.migrated -
      result.missing -
      result.mismatched -
      result.invalid;
    console.log({ ...result, skipped });
    if (result.missing || result.mismatched || result.invalid)
      process.exitCode = 1;
  } catch (error) {
    console.error(
      '补录失败',
      (error as NodeJS.ErrnoException).code ?? 'unknown',
    );
    process.exitCode = 1;
  } finally {
    await db.end();
  }
}
