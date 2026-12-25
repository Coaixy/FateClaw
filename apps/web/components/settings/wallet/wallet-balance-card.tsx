'use client';

import { useState } from 'react';
import { Crown, Eye, EyeOff } from 'lucide-react';
import { IconButton } from '@fateclaw/chat-ui/ui';
import { useI18n } from '@/lib/i18n';
import type { BillingStatus } from '@/features/billing/api';

export function WalletBalanceCard({ billing }: { billing: BillingStatus }) {
  const { t, formatNumber } = useI18n();
  const [hidden, setHidden] = useState(false);
  const number = (amount: number) =>
    hidden
      ? '••••'
      : formatNumber(amount, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        });
  const value = number(billing.available_coins);
  return (
    <section
      className="lf-balance-card"
      aria-label={t('pages.wallet.availableBalance')}
    >
      <div className="lf-balance-top">
        <div>
          <h2>{t('pages.wallet.availableBalance')}</h2>
          <IconButton
            label={t(
              hidden ? 'letfate.balanceVisible' : 'letfate.balanceHidden',
            )}
            onClick={() => setHidden(!hidden)}
          >
            {hidden ? <EyeOff size={17} /> : <Eye size={17} />}
          </IconButton>
        </div>
        <span className="lf-plan-status">
          <Crown size={15} />
          {t(
            billing.membership.active
              ? 'letfate.statusActive'
              : 'letfate.statusInactive',
          )}
        </span>
      </div>
      <strong
        className="lf-amount"
        data-long={value.length > 9}
        data-medium={value.length === 9}
      >
        {value}
      </strong>
      <dl>
        <div>
          <dt>{t('pages.wallet.purchasedBalance')}</dt>
          <dd>{number(billing.purchased_coins)}</dd>
        </div>
        <div>
          <dt>{t('pages.wallet.bonusBalance')}</dt>
          <dd>{number(billing.bonus_coins)}</dd>
        </div>
      </dl>
    </section>
  );
}
