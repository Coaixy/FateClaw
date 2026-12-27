/**
 * 将内部积分金额格式化为统一展示文案。
 */
export function formatCoins(coins: number): string {
  const amount = Number.isFinite(coins) ? coins : 0;
  return `${amount.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} 积分`;
}

/**
 * 将带正负号的积分变动格式化为统一展示文案。
 */
export function formatSignedCoins(coins: number): string {
  const sign = coins > 0 ? '+' : coins < 0 ? '-' : '';
  return `${sign}${formatCoins(Math.abs(coins))}`;
}
