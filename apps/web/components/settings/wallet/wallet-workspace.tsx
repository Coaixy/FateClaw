'use client';

import { AlertCircle, ReceiptText, Wallet } from 'lucide-react';
import { Button } from '@fateclaw/chat-ui/ui';
import { AppShell } from '@/components/app-shell';
import { PageHeader } from '@/components/ui/mobile-layout';
import { WorkspaceTabs } from '@/components/ui/workspace-tabs';
import { useWalletOverview } from '@/features/billing/hooks/use-wallet-overview';
import { useI18n } from '@/lib/i18n';
import { MeteredPricing } from '../metered-pricing';
import { WalletBalanceCard } from './wallet-balance-card';
import { WalletRechargePanel } from './wallet-recharge-panel';
import { WalletTransactionsPanel } from './wallet-transactions-panel';

export function WalletWorkspace() {
  const { t } = useI18n();
  const {
    billingInfo,
    transactions,
    rechargeOrders,
    rechargeStats,
    owner,
    parts,
    refreshing,
    refresh,
  } = useWalletOverview();
  function notice(
    part: {
      refreshing: boolean;
      failed: boolean;
      refresh: () => Promise<void>;
      value?: unknown;
    },
    label: string,
  ) {
    if (part.failed)
      return (
        <div className="lf-account-error" role="alert">
          <AlertCircle size={18} />
          <span>
            {t('pages.wallet.sectionFailed', { label })}{' '}
            {part.value !== undefined && t('pages.wallet.lastLoaded')}
          </span>
          <Button
            variant="ghost"
            type="button"
            onClick={() => void part.refresh()}
          >
            {t('history.retry')}
          </Button>
        </div>
      );
    if (part.refreshing && part.value === undefined)
      return (
        <div role="status" aria-label={label}>
          <div className="ui-skeleton h-10" />
        </div>
      );
    return null;
  }
  return (
    <AppShell>
      <div className="ui-page lf-account">
        <PageHeader>
          <h1>{t('letfate.allowance')}</h1>
        </PageHeader>
        <div className="lf-account-body">
          {notice(parts.status, t('pages.wallet.availableBalance'))}
          {billingInfo && (
            <div className="lf-overview">
              <WalletBalanceCard billing={billingInfo} />
              {billingInfo.available_coins < 0 && (
                <p className="lf-account-error">
                  <AlertCircle size={17} />
                  {t('pages.wallet.arrearsHint')}
                </p>
              )}
            </div>
          )}
          {notice(parts.pricing, t('letfate.priceTitle'))}
          {parts.pricing.value && (
            <section className="rounded-xl border border-hairline bg-surface-card p-4">
              <h2 className="mb-2 text-sm font-medium">
                {t('letfate.priceTitle')}
              </h2>
              <MeteredPricing model={parts.pricing.value.model} />
            </section>
          )}
          <WorkspaceTabs
            key={owner}
            label={t('letfate.allowance')}
            tabs={[
              {
                id: 'recharge',
                label: t('letfate.modeTopUp'),
                icon: Wallet,
                content: (
                  <>
                    {notice(parts.orders, t('pages.wallet.historyOrders'))}
                    {notice(parts.stats, t('letfate.totalRecharge'))}
                    <WalletRechargePanel
                      orders={rechargeOrders}
                      stats={rechargeStats}
                      refreshing={refreshing}
                      onChanged={refresh}
                    />
                  </>
                ),
              },
              {
                id: 'transactions',
                label: t('letfate.modeBill'),
                icon: ReceiptText,
                content: (
                  <>
                    {notice(parts.ledger, t('letfate.modeBill'))}
                    {parts.ledger.value !== undefined && (
                      <WalletTransactionsPanel transactions={transactions} />
                    )}
                  </>
                ),
              },
            ]}
          />
        </div>
      </div>
    </AppShell>
  );
}
