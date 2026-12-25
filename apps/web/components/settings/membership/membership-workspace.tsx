'use client';

import { PageHeader } from '@/components/ui/mobile-layout';

import { useState } from 'react';
import {
  CalendarDays,
  Crown,
  Gauge,
  MessageCircle,
  ReceiptText,
  Sparkles,
  Wallet,
  Zap,
  AlertCircle,
} from 'lucide-react';
import { Button } from '@fateclaw/chat-ui/ui';
import { AppShell } from '@/components/app-shell';
import { WorkspaceTabs } from '@/components/ui/workspace-tabs';
import { WalletBalanceCard } from '@/components/settings/wallet/wallet-balance-card';
import { WalletRechargePanel } from '@/components/settings/wallet/wallet-recharge-panel';
import { WalletTransactionsPanel } from '@/components/settings/wallet/wallet-transactions-panel';
import { billingApi } from '@/features/billing/api';
import { useMembershipOverview } from '@/features/billing/hooks/use-membership-overview';
import { useWalletOverview } from '@/features/billing/hooks/use-wallet-overview';
import { DEFAULT_MEMBERSHIP_NAME } from '@fateclaw/contracts/membership';
import { useI18n } from '@/lib/i18n';
import { formatCoins } from '@/lib/soft-currency';
import { useConfirm } from '@/lib/use-confirm';
import { useToast } from '@/lib/use-toast';
import type { BillingStatus } from '@/features/billing/api';

type MembershipStatus = BillingStatus['membership'];
type MembershipPlan = BillingStatus['membership_plans'][number];
function resolvePlanDisplayName(plan: Pick<MembershipPlan, 'name'>) {
  return plan.name?.trim() || DEFAULT_MEMBERSHIP_NAME;
}

function SubscriptionCard({
  plan,
  membership,
  monthlyMessages,
  busy,
  onSubscribe,
}: {
  plan: MembershipPlan;
  membership: MembershipStatus;
  monthlyMessages?: number;
  busy: boolean;
  onSubscribe: (plan: MembershipPlan) => void;
}) {
  const { formatNumber, formatDate, t, locale } = useI18n();
  const price = plan.monthly_price_coins;
  const active = membership.active;
  const benefits = [
    { icon: Sparkles, label: 'dailyLimit', value: 'noDebit' },
    { icon: Zap, label: 'priority', value: 'queue' },
    { icon: Gauge, label: 'usage', value: 'meterNote' },
  ];
  return (
    <section className="lf-plan" aria-label={t('pages.membership.detailAria')}>
      <header className="lf-plan-head">
        <h2>{resolvePlanDisplayName(plan)}</h2>
        <div className="lf-price">
          {plan.display_price_coins > price && (
            <del>{formatCoins(plan.display_price_coins, locale)}</del>
          )}
          <span>
            <strong>{formatNumber(price, { maximumFractionDigits: 2 })}</strong>{' '}
            {t('letfate.creditUnit')} {t('pages.membership.perMonth')}
          </span>
        </div>
      </header>
      <dl className="ui-facts">
        {active && membership.current_period_end && (
          <div>
            <dt>
              <CalendarDays />
              {t('pages.membership.expiresAt')}
            </dt>
            <dd>
              {formatDate(membership.current_period_end, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              })}
            </dd>
          </div>
        )}
        {active && monthlyMessages !== undefined && (
          <div>
            <dt>
              <MessageCircle />
              {t('pages.membership.monthlyMessages')}
            </dt>
            <dd>{formatNumber(monthlyMessages)}</dd>
          </div>
        )}
        {benefits.map(({ icon: Icon, label, value }) => (
          <div key={label}>
            <dt>
              <Icon />
              {t('letfate.' + label)}
            </dt>
            <dd>{t('letfate.' + value)}</dd>
          </div>
        ))}
      </dl>
      <Button
        type="button"
        className="lf-primary"
        disabled={!plan.enabled}
        loading={busy}
        onClick={() => onSubscribe(plan)}
        icon={plan.enabled ? <Crown size={17} /> : undefined}
      >
        {t(
          !plan.enabled
            ? 'pages.membership.planDisabled'
            : active
              ? 'letfate.extend'
              : 'letfate.join',
        )}
      </Button>
    </section>
  );
}

/** Keep subscription and wallet refreshes shared across all billing tabs. */
export function MembershipWorkspace() {
  const { confirm } = useConfirm();
  const { toast } = useToast();
  const { locale, t } = useI18n();
  const {
    billingInfo,
    usage,
    loading: membershipLoading,
    error: membershipError,
    refresh: refreshMembership,
  } = useMembershipOverview();
  const {
    billingInfo: walletBilling,
    transactions,
    rechargeOrders,
    rechargeStats,
    loading: walletLoading,
    refreshing: walletRefreshing,
    error: walletError,
    refresh: refreshWallet,
  } = useWalletOverview();
  const [membershipBusy, setMembershipBusy] = useState(false);

  const handleSubscribeMembership = async (plan: MembershipPlan) => {
    const membership = (walletBilling ?? billingInfo)?.membership;
    if (!membership || membershipBusy || !plan.enabled) return;

    const priceText = formatCoins(plan.monthly_price_coins, locale);
    const planDisplayName = resolvePlanDisplayName(plan);
    const isRenewal = Boolean(membership.active);
    const ok = await confirm({
      title: isRenewal
        ? t('pages.membership.confirmRenewTitle')
        : t('pages.membership.confirmSubscribeTitle'),
      message: isRenewal
        ? t('pages.membership.confirmRenewPlanMessage', {
            plan: planDisplayName,
            price: priceText,
          })
        : t('pages.membership.confirmSubscribePlanMessage', {
            plan: planDisplayName,
            price: priceText,
          }),
      confirmLabel: isRenewal
        ? t('pages.membership.confirmRenew')
        : t('pages.membership.confirmSubscribe'),
      cancelLabel: t('common.cancel'),
    });
    if (!ok) return;

    setMembershipBusy(true);
    try {
      await billingApi.subscribeMembership({ plan_key: plan.plan_key });
      toast('success', t(isRenewal ? 'letfate.renewed' : 'letfate.joined'));
      await Promise.all([refreshMembership(), refreshWallet()]);
    } catch (err) {
      toast(
        'error',
        err instanceof Error
          ? err.message
          : t('pages.membership.subscribeFailed'),
      );
    } finally {
      setMembershipBusy(false);
    }
  };

  const billing = walletBilling ?? billingInfo;
  const plan = billing?.membership_plans[0];
  const loading = membershipLoading || walletLoading;
  const error = walletError || membershipError;
  const trouble = error ? (
    <div className="lf-account-error" role="alert">
      <AlertCircle size={18} />
      <span>{error}</span>
      <Button
        variant="ghost"
        type="button"
        disabled={walletRefreshing || membershipBusy}
        onClick={() => void Promise.all([refreshMembership(), refreshWallet()])}
      >
        {t('history.retry')}
      </Button>
    </div>
  ) : null;
  const pendingWallet = walletRefreshing ? (
    <div
      className="ui-skeleton h-20"
      role="status"
      aria-label={t('common.loading')}
    />
  ) : (
    trouble
  );

  return (
    <AppShell>
      <div className="ui-page lf-account">
        <PageHeader>
          <h1>{t('letfate.allowance')}</h1>
        </PageHeader>
        {!billing && !loading && trouble}
        {loading ? (
          <div
            className="lf-account-body"
            role="status"
            aria-label={t('common.loading')}
          >
            <div className="ui-skeleton lf-balance-skeleton" />
            <div className="ui-skeleton lf-panel-skeleton" />
          </div>
        ) : (
          billing && (
            <div className="lf-account-body">
              <div className="lf-overview">
                <WalletBalanceCard billing={billing} />
                {walletBilling && trouble}
                {billing.available_coins < 0 && (
                  <p className="lf-account-error">
                    <AlertCircle size={17} />
                    {t('pages.wallet.arrearsHint')}
                  </p>
                )}
              </div>
              <WorkspaceTabs
                label={t('pages.membership.title')}
                tabs={[
                  {
                    id: 'subscription',
                    label: t('letfate.modeAccount'),
                    accessibleLabel: t('pages.membership.tabs.subscription'),
                    icon: Crown,
                    content: plan ? (
                      <>
                        {!walletBilling && walletError && trouble}
                        <SubscriptionCard
                          plan={plan}
                          membership={billing.membership}
                          monthlyMessages={usage?.monthly_messages}
                          busy={membershipBusy}
                          onSubscribe={(plan) =>
                            void handleSubscribeMembership(plan)
                          }
                        />
                      </>
                    ) : (
                      <p className="ui-blank">
                        {t('pages.membership.noPlans')}
                      </p>
                    ),
                  },
                  {
                    id: 'recharge',
                    label: t('letfate.modeTopUp'),
                    accessibleLabel: t('pages.membership.tabs.recharge'),
                    icon: Wallet,
                    content: walletBilling ? (
                      <WalletRechargePanel
                        orders={rechargeOrders}
                        stats={rechargeStats}
                        refreshing={walletRefreshing}
                        onChanged={refreshWallet}
                      />
                    ) : (
                      trouble
                    ),
                  },
                  {
                    id: 'transactions',
                    label: t('letfate.modeBill'),
                    accessibleLabel: t('pages.membership.tabs.transactions'),
                    icon: ReceiptText,
                    content: walletBilling ? (
                      <WalletTransactionsPanel transactions={transactions} />
                    ) : (
                      trouble
                    ),
                  },
                ]}
              />
            </div>
          )
        )}
      </div>
    </AppShell>
  );
}
