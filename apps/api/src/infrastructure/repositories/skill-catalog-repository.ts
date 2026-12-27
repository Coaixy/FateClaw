import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';

export interface SkillGlobalConfig {
  skill_name: string;
  globally_enabled: boolean;
  updated_at: string;
  updated_by: string | null;
}

export async function getAllSkillGlobalConfigs(): Promise<SkillGlobalConfig[]> {
  const { rows } = await getDbPool().query(
    'SELECT skill_name, globally_enabled, updated_at, updated_by FROM skill_global_config ORDER BY skill_name',
  );
  return rows as SkillGlobalConfig[];
}

export async function setSkillGlobalEnabled(
  skillName: string,
  enabled: boolean,
): Promise<void> {
  await getDbPool().query(
    `INSERT INTO skill_global_config(skill_name,globally_enabled,updated_at) VALUES ($2,$1,NOW())
    ON CONFLICT (skill_name) DO UPDATE SET globally_enabled=EXCLUDED.globally_enabled,updated_at=NOW()`,
    [enabled, skillName],
  );
}

export async function seedOfficialSkills(skillNames: string[]): Promise<void> {
  if (skillNames.length === 0) return;
  await getDbPool().query(
    `INSERT INTO skill_global_config (skill_name, globally_enabled, updated_at)
     SELECT name,true,NOW() FROM unnest($1::text[]) AS catalog(name)
     ON CONFLICT (skill_name) DO NOTHING`,
    [skillNames],
  );
}

export async function getResolvedEnabledOfficialSkillNames(
  _userId?: string,
  db: DbQueryable = getDbPool(),
): Promise<string[]> {
  const { rows } = await db.query(
    `SELECT skill_name FROM skill_global_config
     WHERE globally_enabled = true
     ORDER BY skill_name`,
  );
  return (rows as { skill_name: string }[]).map((row) => row.skill_name);
}
