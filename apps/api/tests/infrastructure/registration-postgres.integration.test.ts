import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ pool: null as pg.Pool | null }));
vi.mock('#infrastructure/db-pool', () => ({
  getDbPool: () => state.pool,
}));
vi.mock('#infrastructure/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock('#infrastructure/config', () => ({ MAX_OVERDRAFT_COINS: 50 }));
vi.mock('#infrastructure/db', () => ({
  getUserByPhone: (phone: string) => getUserByPhoneUsing(state.pool!, phone),
}));
vi.mock('#modules/user/sms-captcha-service', () => ({
  verifySMSCaptcha: vi.fn(async () => 'synthetic-sms-verification'),
}));

import { MIGRATIONS } from '#infrastructure/migrations/manifest';
import { getUserByPhoneUsing } from '#infrastructure/repositories/users-repository';
import { registerUser } from '#modules/user/auth-service';
const connectionString = process.env.FATECLAW_TEST_INVITES_DATABASE_URL;
describe.skipIf(!connectionString)('V2 phone signup', () => {
  let admin: pg.Pool;
  const database = 'signup_' + randomUUID().replaceAll('-', '');
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString });
    await admin.query(`CREATE DATABASE "${database}"`);
    const url = new URL(connectionString!);
    url.pathname = '/' + database;
    state.pool = new pg.Pool({ connectionString: url.toString() });
    const client = await state.pool.connect();
    try {
      for (const migration of MIGRATIONS) {
        await client.query('BEGIN');
        await migration.up(client);
        await client.query('COMMIT');
      }
    } finally {
      client.release();
    }
  });
  afterAll(async () => {
    await state.pool?.end();
    await admin.query(`DROP DATABASE "${database}"`);
    await admin.end();
  });
  it('registers without writing membership, invitation or pool preference', async () => {
    const user = await registerUser(
      '13900003621',
      'synthetic-password',
      '123456',
      '127.0.0.1',
    );
    expect(
      (await state.pool!.query('select id from users where id=$1', [user.id]))
        .rowCount,
    ).toBe(1);
    for (const table of [
      'user_memberships',
      'registration_invites',
      'user_model_preferences',
    ])
      expect((await state.pool!.query('select * from ' + table)).rowCount).toBe(
        0,
      );
  });
});
