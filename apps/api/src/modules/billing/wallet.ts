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
