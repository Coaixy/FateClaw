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
  w.purchased_coins::float8 AS purchased_coins,
  w.bonus_coins::float8 AS bonus_coins,
  w.reserved_coins::float8 AS reserved_coins,
  u.created_at
`;

export async function getUserByIdUsing(
  queryable: DbQueryable,
  id: string,
  opts?: { forUpdate?: boolean },
): Promise<User | undefined> {
  if (opts?.forUpdate) {
    // Read the balance in a fresh statement after any competing debit has committed.
    await queryable.query(
      'SELECT u.id FROM users u WHERE u.id=$1 FOR UPDATE OF u',
      [id],
    );
    await queryable.query(
      'SELECT id FROM wallets WHERE user_id=$1 FOR UPDATE',
      [id],
    );
  }
  return queryOne<User>(
    queryable,
    `SELECT ${USER_SELECT_COLUMNS}
     FROM users u JOIN wallet_balances w ON w.user_id=u.id
     WHERE u.id = $1`,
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
     FROM users u JOIN wallet_balances w ON w.user_id=u.id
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
       (id,phone,phone_verified,password_hash,role,created_at)
       VALUES ($1,$2,$3,$4,$5,$6)`,
    [
      user.id,
      user.phone,
      user.phone_verified,
      user.password_hash,
      user.role,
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
     FROM users u JOIN wallet_balances w ON w.user_id=u.id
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
       FROM users u JOIN wallet_balances w ON w.user_id=u.id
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

export function userTurnPermissions(userId: string) {
  return queryOne<import('@fateclaw/contracts/profile').TurnPermissionsDto>(
    getDbPool(),
    `SELECT u.soul_edit_enabled AS soul,
      c.enabled AND m.chat_editing_enabled IS TRUE AS memory
    FROM users u CROSS JOIN memory_control c
    LEFT JOIN memory_settings m ON m.owner_user_id=u.id
    WHERE u.id=$1 AND c.id='default'`,
    [userId],
  );
}

export function userProfile(userId: string) {
  return queryOne<{ soul_content: string; soul_edit_enabled: boolean }>(
    getDbPool(),
    'SELECT soul_content,soul_edit_enabled FROM users WHERE id=$1',
    [userId],
  );
}

export async function updateUserSoulContent(
  userId: string,
  content: string,
  baseHash: string,
) {
  const result = await getDbPool().query(
    `UPDATE users SET soul_content=$2 WHERE id=$1 AND encode(sha256(convert_to(soul_content,'UTF8')),'hex')=$3`,
    [userId, content, baseHash],
  );
  return result.rowCount ? soulHash(content) : null;
}

export function soulHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function updateUserSoulEditEnabled(
  userId: string,
  enabled: boolean,
) {
  return !!(
    await getDbPool().query(
      'UPDATE users SET soul_edit_enabled=$2 WHERE id=$1',
      [userId, enabled],
    )
  ).rowCount;
}
