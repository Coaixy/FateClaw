import type { Locale } from './i18n';

function resolveNumberLocale(locale?: Locale): string {
  return locale === 'zh-TW' ? 'zh-TW' : locale === 'en' ? 'en' : 'zh-CN';
}

export function formatCoins(coins: number, locale?: Locale): string {
  const amount = Number.isFinite(coins) ? coins : 0;
  const formattedAmount = amount.toLocaleString(resolveNumberLocale(locale), {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (locale === 'en') {
    return `${formattedAmount} credits`;
  }
  return locale === 'zh-TW'
    ? `${formattedAmount} 積分`
    : `${formattedAmount} 积分`;
}

export function formatSignedCoins(coins: number, locale?: Locale): string {
  const sign = coins > 0 ? '+' : coins < 0 ? '-' : '';
  return `${sign}${formatCoins(Math.abs(coins), locale)}`;
}
