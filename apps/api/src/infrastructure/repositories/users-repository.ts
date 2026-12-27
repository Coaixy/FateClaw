import { createHash } from 'node:crypto';
import { User } from '#shared/types';
import type { DbQueryable } from '#infrastructure/db-pool';
import { getDbPool } from '#infrastructure/db-pool';
import { queryOne } from '#infrastructure/typed-query';

const USER_SELECT_COLUMNS = `
  u.id,
  u.phone,
  u.phone_verified,
  u.password_hash,
  u.auth_token_version,
  u.role,
  u.purchased_coins::float8 AS purchased_coins,
  u.bonus_coins::float8 AS bonus_coins,
  u.reserved_coins::float8 AS reserved_coins,
  u.soul_content,
  u.soul_edit_enabled,
  u.created_at
`;

export async function getUserByIdUsing(
  queryable: DbQueryable,
  id: string,
  opts?: { forUpdate?: boolean },
): Promise<User | undefined> {
  const forUpdateClause = opts?.forUpdate ? ' FOR UPDATE OF u' : '';
  return queryOne<User>(
    queryable,
    `SELECT ${USER_SELECT_COLUMNS}
     FROM users u
     WHERE u.id = $1${forUpdateClause}`,
    [id],
  );
}

export async function getUserByPhoneUsing(
  queryable: DbQueryable,
  phone: string,
): Promise<User | undefined> {
  return queryOne<User>(
    queryable,
    `SELECT ${USER_SELECT_COLUMNS}
     FROM users u
     WHERE u.phone = $1`,
    [phone],
  );
}

export async function createUser(user: User): Promise<void> {
  await createUserUsing(getDbPool(), user);
}

export async function createUserUsing(
  queryable: DbQueryable,
  user: User,
): Promise<void> {
  await queryable.query(
    `INSERT INTO users
       (id, phone, phone_verified, password_hash, role,
        purchased_coins, bonus_coins, reserved_coins,
        created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      user.id,
      user.phone,
      user.phone_verified,
      user.password_hash,
      user.role,
      user.purchased_coins,
      user.bonus_coins,
      user.reserved_coins,
      user.created_at,
    ],
  );
}

export interface AdminUsersPageRow {
  users: User[];
  total: number;
}

export async function listUsersPageForAdmin(opts: {
  limit: number;
  offset: number;
  query?: string;
}): Promise<AdminUsersPageRow> {
  const where: string[] = [];
  const values: unknown[] = [];
  let index = 1;
  const trimmedQuery = opts.query?.trim();
  if (trimmedQuery) {
    where.push(`(u.phone ILIKE $${index} OR u.id ILIKE $${index})`);
    values.push(`%${trimmedQuery}%`);
    index += 1;
  }
  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countValues = [...values];
  values.push(opts.limit, opts.offset);
  const { rows } = await getDbPool().query(
    `SELECT ${USER_SELECT_COLUMNS},
            COUNT(*) OVER()::int AS __total
     FROM users u
     ${whereClause}
     ORDER BY u.created_at DESC
     LIMIT $${index} OFFSET $${index + 1}`,
    values,
  );
  let total =
    rows.length > 0 ? Number((rows[0] as { __total: number }).__total) : 0;
  if (rows.length === 0 && opts.offset > 0) {
    const count = await getDbPool().query(
      `SELECT COUNT(*)::int AS total
       FROM users u
       ${whereClause}`,
      countValues,
    );
    total = Number((count.rows[0] as { total: number }).total);
  }
  return {
    users: (rows as Array<User & { __total: number }>).map(
      ({ __total: _total, ...user }) => user,
    ),
    total,
  };
}

export async function getUserById(id: string): Promise<User | undefined> {
  return getUserByIdUsing(getDbPool(), id);
}

export async function getUserByPhone(phone: string): Promise<User | undefined> {
  return getUserByPhoneUsing(getDbPool(), phone);
}

export async function updateUserPasswordHash(
  userId: string,
  passwordHash: string,
): Promise<User> {
  await getDbPool().query(
    `UPDATE users
     SET password_hash = $1,
         auth_token_version = auth_token_version + 1
     WHERE id = $2`,
    [passwordHash, userId],
  );
  const user = await getUserById(userId);
  if (!user) {
    throw new Error('用户不存在');
  }
  return user;
}

export async function getUserSoulContent(userId: string): Promise<string> {
  const row = await queryOne<{ soul_content: string | null }>(
    getDbPool(),
    'SELECT soul_content FROM users WHERE id = $1',
    [userId],
  );
  return row?.soul_content ?? '';
}

export async function getUserSoulEditEnabled(userId: string): Promise<boolean> {
  const row = await queryOne<{ soul_edit_enabled: boolean | null }>(
    getDbPool(),
    'SELECT soul_edit_enabled FROM users WHERE id = $1',
    [userId],
  );
  return row?.soul_edit_enabled ?? true;
}

export async function updateUserSoulContent(
  userId: string,
  content: string,
  options: { editEnabled?: boolean; baseHash?: string } = {},
): Promise<string | null> {
  const client = await getDbPool().connect();
  try {
    await client.query('BEGIN');
    const current = await client.query<{ soul_content: string }>(
      'SELECT soul_content FROM users WHERE id = $1 FOR UPDATE',
      [userId],
    );
    const stale =
      !current.rows[0] ||
      (options.baseHash !== undefined &&
        soulHash(current.rows[0].soul_content) !==
          options.baseHash.toLowerCase());
    if (!stale)
      await client.query(
        'UPDATE users SET soul_content = $2, soul_edit_enabled = COALESCE($3::boolean, soul_edit_enabled) WHERE id = $1',
        [userId, content, options.editEnabled ?? null],
      );
    await client.query('COMMIT');
    return stale ? null : soulHash(content);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export function soulHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function updateUserSoulEditEnabled(
  userId: string,
  enabled: boolean,
): Promise<void> {
  await getDbPool().query(
    'UPDATE users SET soul_edit_enabled = $1 WHERE id = $2',
    [enabled, userId],
  );
}

export async function getUserByAccountId(
  accountId: string,
): Promise<User | undefined> {
  return queryOne<User>(
    getDbPool(),
    `SELECT ${USER_SELECT_COLUMNS}
     FROM users u
     JOIN accounts a ON a.owner_id = u.id
     WHERE a.id = $1`,
    [accountId],
  );
}
