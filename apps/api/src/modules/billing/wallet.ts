import { expireUserBonusBalanceBefore, getUserById } from '#infrastructure/db';
import {
  calculateAvailableSpendableCoins,
  isSpendableBalanceInArrears,
  type SpendableBalanceState,
} from '#shared/balance-coins';

export function walletBalanceSummary(balance: SpendableBalanceState) {
  return {
    purchasedCoins: balance.purchased_coins,
    bonusCoins: balance.bonus_coins,
    reservedCoins: balance.reserved_coins,
    availableCoins: calculateAvailableSpendableCoins(balance),
    inArrears: isSpendableBalanceInArrears(balance),
  };
}

export type WalletBalanceSummary = ReturnType<typeof walletBalanceSummary>;
export interface RequestWalletSnapshot {
  userId: string;
  wallet: WalletBalanceSummary;
}

export async function getRequestWalletSnapshot(
  userId: string,
): Promise<RequestWalletSnapshot> {
  await expireUserBonusBalanceBefore(userId, new Date().toISOString());
  const user = await getUserById(userId);
  if (!user) throw new Error('用户不存在');
  return { userId, wallet: walletBalanceSummary(user) };
}
