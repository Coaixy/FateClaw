'use client';

import { AlertCircle, ReceiptText, Wallet } from 'lucide-react';
import { Button } from '@fateclaw/chat-ui/ui';
import { AppShell } from '@/components/app-shell';
import { PageHeader } from '@/components/ui/mobile-layout';
import { WorkspaceTabs } from '@/components/ui/workspace-tabs';
import { useWalletOverview } from '@/features/billing/hooks/use-wallet-overview';
import { useI18n } from '@/lib/i18n';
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
    loading,
    refreshing,
    error,
    refresh,
  } = useWalletOverview();
  return (
    <AppShell>
      <div className="ui-page lf-account">
        <PageHeader>
          <h1>{t('letfate.allowance')}</h1>
        </PageHeader>
        <div className="lf-account-body">
          {error && (
            <div className="lf-account-error" role="alert">
              <AlertCircle size={18} />
              <span>{error}</span>
              <Button
                variant="ghost"
                type="button"
                disabled={refreshing}
                onClick={() => void refresh()}
              >
                {t('history.retry')}
              </Button>
            </div>
          )}
          {loading ? (
            <div role="status" aria-label={t('common.loading')}>
              <div className="ui-skeleton lf-balance-skeleton" />
              <div className="ui-skeleton lf-panel-skeleton" />
            </div>
          ) : (
            billingInfo && (
              <>
                <div className="lf-overview">
                  <WalletBalanceCard billing={billingInfo} />
                  {billingInfo.available_coins < 0 && (
                    <p className="lf-account-error">
                      <AlertCircle size={17} />
                      {t('pages.wallet.arrearsHint')}
                    </p>
                  )}
                </div>
                <WorkspaceTabs
                  label={t('letfate.allowance')}
                  tabs={[
                    {
                      id: 'recharge',
                      label: t('letfate.modeTopUp'),
                      icon: Wallet,
                      content: (
                        <WalletRechargePanel
                          orders={rechargeOrders}
                          stats={rechargeStats}
                          refreshing={refreshing}
                          onChanged={refresh}
                        />
                      ),
                    },
                    {
                      id: 'transactions',
                      label: t('letfate.modeBill'),
                      icon: ReceiptText,
                      content: (
                        <WalletTransactionsPanel transactions={transactions} />
                      ),
                    },
                  ]}
                />
              </>
            )
          )}
        </div>
      </div>
    </AppShell>
  );
}
