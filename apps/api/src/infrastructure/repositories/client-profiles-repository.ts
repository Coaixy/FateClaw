import { getDbPool, type DbQueryable } from '#infrastructure/db-pool';
import type { ClientProfile } from '#shared/types';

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
