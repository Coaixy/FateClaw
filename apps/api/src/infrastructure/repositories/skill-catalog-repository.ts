import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';

export interface SkillGlobalConfig {
  skill_name: string;
  globally_enabled: boolean;
  updated_at: string;
  updated_by: string | null;
}

/** 获取所有系统排盘的全局配置。 */
export async function getAllSkillGlobalConfigs(): Promise<SkillGlobalConfig[]> {
  const { rows } = await getDbPool().query(
    'SELECT skill_name, globally_enabled, updated_at, updated_by FROM skill_global_config ORDER BY skill_name',
  );
  return rows as SkillGlobalConfig[];
}

/** 后台设置系统排盘的全局开关 */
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

/**
 * 将系统排盘列表同步到 skill_global_config 表。
 * 使用 ON CONFLICT DO NOTHING，已有的条目（含开关状态）不会被覆盖。
 * 在读取兼容 catalog 或后台管理接口时调用，确保新增系统排盘自动入库。
 */
export async function seedOfficialSkills(skillNames: string[]): Promise<void> {
  if (skillNames.length === 0) return;
  // A temporary registry change should never erase a previous switch.
  await getDbPool().query(
    `INSERT INTO skill_global_config (skill_name, globally_enabled, updated_at)
     SELECT name,true,NOW() FROM unnest($1::text[]) AS catalog(name)
     ON CONFLICT (skill_name) DO NOTHING`,
    [skillNames],
  );
}

/**
 * 解析用户当前可用的系统排盘名称列表。
 * 用户侧不再单独覆盖，始终跟随后台全局开关。
 */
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
