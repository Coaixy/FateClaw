import { isolatedDatabase } from '../isolated-db.js';
import { it, expect, vi } from 'vitest';
vi.mock('#modules/user/sms-captcha-service', () => ({
  verifySMSCaptcha: vi.fn(async () => 'synthetic-sms-verification'),
}));

import { registerUser } from '#modules/user/auth-service';
isolatedDatabase('V2 phone signup', (db) => {
  it('registers a unique phone and opens exactly one empty wallet', async () => {
    const user = await registerUser(
      '13900003621',
      'synthetic-password',
      '123456',
      '127.0.0.1',
    );
    expect(
      (await db().query('select id from users where id=$1', [user.id]))
        .rowCount,
    ).toBe(1);
    await expect(
      registerUser('13900003621', 'synthetic-password', '123456', '127.0.0.1'),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(
      (
        await db().query(
          'SELECT user_id,purchased_coins,bonus_coins FROM wallet_balances',
        )
      ).rows,
    ).toEqual([
      { user_id: user.id, purchased_coins: '0.00', bonus_coins: '0.00' },
    ]);
  });
});
