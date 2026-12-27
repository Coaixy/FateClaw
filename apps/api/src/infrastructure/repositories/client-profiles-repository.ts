import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import type { ClientProfile } from '#shared/types';

/** 客户档案表的标准列清单，用于带表别名 c 的 SELECT/JOIN 查询。 */
const CLIENT_PROFILE_SELECT_COLUMNS = `
  c.id,
  c.user_id,
  c.name,
  c.gender,
  c.solar_date,
  c.hour,
  c.minute,
  c.birthplace,
  c.notes,
  c.tags,
  c.status,
  c.created_at,
  c.updated_at,
  c.deleted_at
`;

/**
 * 按 id 读取属于指定卦师的在档客户。
 *
 * @param id 客户档案 ID。
 * @param userId 客户归属用户 ID（owner 隔离）。
 * @returns 命中的客户档案；不存在、已删除或不属于该用户时返回 undefined。
 */
export async function getClientProfile(
  id: string,
  userId: string,
  db: DbQueryable = getDbPool(),
): Promise<ClientProfile | undefined> {
  const { rows } = await db.query(
    `SELECT ${CLIENT_PROFILE_SELECT_COLUMNS}
     FROM client_profiles c
     WHERE c.id = $1 AND c.user_id = $2 AND c.deleted_at IS NULL`,
    [id, userId],
  );
  return rows[0] as ClientProfile | undefined;
}

/**
 * 管理员按 id 读取客户档案（不带 user 归属过滤）。
 *
 * @param id 客户档案 ID。
 * @returns 命中的客户档案；不存在或已删除时返回 undefined。
 * @remarks 仅供后台 admin 查看会话详情时附带客户信息用，无 owner 隔离。
 */
export async function getClientProfileByIdForAdmin(
  id: string,
): Promise<ClientProfile | undefined> {
  const { rows } = await getDbPool().query(
    `SELECT ${CLIENT_PROFILE_SELECT_COLUMNS}
     FROM client_profiles c
     WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [id],
  );
  return rows[0] as ClientProfile | undefined;
}
