import { formatCoins } from '@/lib/soft-currency';
import { useI18n } from '@/lib/i18n';

type WalletBalanceCardProps = {
  availableCoins: number;
  purchasedCoins: number;
  bonusCoins: number;
};

export function WalletBalanceCard({
  availableCoins,
  purchasedCoins,
  bonusCoins,
}: WalletBalanceCardProps) {
  const isInArrears = availableCoins < 0;
  const { locale, t } = useI18n();

  return (
    <section className="border-b border-hairline pb-5 space-y-2">
      <h2 className="font-medium">{t('pages.wallet.availableBalance')}</h2>
      <p className="text-2xl font-semibold tabular-nums">
        {formatCoins(availableCoins, locale)}
      </p>
      {isInArrears && (
        <p className="ui-muted">{t('pages.wallet.arrearsHint')}</p>
      )}
      <dl className="flex flex-wrap gap-x-6 gap-y-1 ui-muted">
        <div className="flex gap-2">
          <dt>{t('pages.wallet.purchasedBalance')}</dt>
          <dd>{formatCoins(purchasedCoins, locale)}</dd>
        </div>
        <div className="flex gap-2">
          <dt>{t('pages.wallet.bonusBalance')}</dt>
          <dd>{formatCoins(bonusCoins, locale)}</dd>
        </div>
      </dl>
    </section>
  );
}
