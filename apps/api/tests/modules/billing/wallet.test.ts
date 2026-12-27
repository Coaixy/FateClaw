import { describe, expect, it, vi } from 'vitest';
import { getRequestWalletSnapshot } from '#modules/billing/wallet';

const db = vi.hoisted(() => ({
  expireUserBonusBalanceBefore: vi.fn(),
  getUserById: vi.fn(),
}));
vi.mock('#infrastructure/db', () => db);

describe('request wallet', () => {
  it('expires bonus grants first and only carries wallet balances into the request', async () => {
    db.getUserById.mockResolvedValueOnce({
      purchased_coins: 10,
      bonus_coins: 2,
      reserved_coins: 3,
    });
    expect(await getRequestWalletSnapshot('user')).toEqual({
      userId: 'user',
      wallet: {
        purchasedCoins: 10,
        bonusCoins: 2,
        reservedCoins: 3,
        availableCoins: 9,
        inArrears: false,
      },
    });
    expect(db.expireUserBonusBalanceBefore).toHaveBeenCalledBefore(
      db.getUserById,
    );
  });

  it('rejects a missing account before submitting a request', async () => {
    db.getUserById.mockResolvedValueOnce(undefined);
    await expect(getRequestWalletSnapshot('unknown')).rejects.toThrow(
      '用户不存在',
    );
  });
});
