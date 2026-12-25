'use client';

import { useState } from 'react';
import { Check, Crown, ReceiptText, Wallet } from 'lucide-react';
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
type TranslationFn = (
  key: string,
  params?: Record<string, string | number>,
) => string;

function formatMembershipDate(
  value: string | null,
  formatDate: (
    value: string | number | Date,
    options?: Intl.DateTimeFormatOptions,
  ) => string,
) {
  if (!value) return '—';
  return (
    formatDate(value, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }) || '—'
  );
}

function resolvePlanDisplayName(plan: Pick<MembershipPlan, 'name'>) {
  return plan.name?.trim() || DEFAULT_MEMBERSHIP_NAME;
}

function SubscriptionCard({
  plan,
  membership,
  monthlyMessages,
  busy,
  formatDate,
  formatNumber,
  locale,
  onSubscribe,
  t,
}: {
  plan: MembershipPlan;
  membership: MembershipStatus | null | undefined;
  monthlyMessages: number;
  busy: boolean;
  formatDate: (
    value: string | number | Date,
    options?: Intl.DateTimeFormatOptions,
  ) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  locale: Parameters<typeof formatCoins>[1];
  onSubscribe: (plan: MembershipPlan) => void;
  t: TranslationFn;
}) {
  const isActive = Boolean(membership?.active);
  const planDisplayName = resolvePlanDisplayName(plan);
  const price = formatCoins(plan.monthly_price_coins, locale);
  const actionLabel = isActive
    ? t('pages.membership.renewPlan', { plan: planDisplayName })
    : t('pages.membership.subscribePlan', { plan: planDisplayName });
  const buttonLabel = !plan.enabled
    ? t('pages.membership.planDisabled')
    : actionLabel;
  const buttonDisabled = busy || !plan.enabled;
  const dateValue = formatMembershipDate(
    membership?.current_period_end ?? null,
    formatDate,
  );

  return (
    <section aria-label={t('pages.membership.detailAria')} className="ui-block">
      <div className="flex justify-between items-baseline flex-wrap gap-2">
        <h2 className="text-base font-medium">{planDisplayName}</h2>
        <span className="ui-muted">
          {t(
            isActive
              ? 'pages.membership.subscribed'
              : 'pages.membership.notSubscribed',
          )}
        </span>
      </div>
      <div className="flex items-baseline gap-2 flex-wrap">
        <strong className="font-semibold text-2xl tabular-nums">{price}</strong>
        <span className="ui-muted">{t('pages.membership.perMonth')}</span>
        {plan.display_price_coins > plan.monthly_price_coins && (
          <del className="ui-muted">
            {formatCoins(plan.display_price_coins, locale)}
          </del>
        )}
      </div>
      {isActive && (
        <dl className="ui-muted flex flex-wrap gap-4">
          <div>
            <dt>{t('pages.membership.expiresAt')}</dt>
            <dd>{dateValue}</dd>
          </div>
          <div>
            <dt>{t('pages.membership.monthlyMessages')}</dt>
            <dd>{formatNumber(monthlyMessages)}</dd>
          </div>
        </dl>
      )}
      <ul className="space-y-3 py-4 border-y border-hairline">
        {[
          'freeModelsDescription',
          'paidModelsDescription',
          'priorityAccessDescription',
        ].map((key) => (
          <li key={key} className="flex gap-3 items-center">
            <Check size={16} aria-hidden="true" />
            {t('pages.membership.' + key)}
          </li>
        ))}
      </ul>
      <p className="ui-muted">
        {t('letfate.extraCost')}
        {isActive ? ' · ' + t('pages.membership.renewHint') : ''}
      </p>
      <Button
        type="button"
        loading={busy}
        disabled={buttonDisabled}
        onClick={() => onSubscribe(plan)}
      >
        {buttonLabel}
      </Button>
    </section>
  );
}

/** Keep subscription and wallet refreshes shared across all billing tabs. */
export function MembershipWorkspace() {
  const { confirm } = useConfirm();
  const { toast } = useToast();
  const { formatDate, formatNumber, locale, t } = useI18n();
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
    const membership = billingInfo?.membership;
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
      // 订阅成功后会改变会员状态与额度，两个数据源都要刷新。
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

  if (membershipLoading || walletLoading) {
    return (
      <AppShell>
        <div className="space-y-4 pt-5 sm:pt-6 lg:pt-0">
          <div className="h-[220px] rounded-2xl border border-hairline bg-surface-card animate-pulse" />
        </div>
      </AppShell>
    );
  }

  const monthlyMessages = usage?.monthly_messages ?? 0;
  const membership = billingInfo?.membership;
  const membershipPlans = billingInfo?.membership_plans ?? [];
  const defaultPlan = membershipPlans[0] ?? null;

  // 钱包余额拆解：剩余额度 = 充值额度 + 赠送额度（内部仍以 coins 计量）。
  const availableCoins = walletBilling?.available_coins ?? 0;
  const purchasedCoins = walletBilling?.purchased_coins ?? 0;
  const bonusCoins = walletBilling?.bonus_coins ?? 0;

  const combinedError = membershipError || walletError;

  return (
    <AppShell>
      <div className="ui-page">
        <header className="ui-page-head">
          <h1>{t('letfate.allowance')}</h1>
        </header>
        <WorkspaceTabs
          label={t('pages.membership.title')}
          tabs={[
            {
              id: 'subscription',
              label: t('pages.membership.tabs.subscription'),
              icon: Crown,
              content: defaultPlan ? (
                <SubscriptionCard
                  plan={defaultPlan}
                  membership={membership}
                  monthlyMessages={monthlyMessages}
                  busy={membershipBusy}
                  formatDate={formatDate}
                  formatNumber={formatNumber}
                  locale={locale}
                  onSubscribe={(plan) => void handleSubscribeMembership(plan)}
                  t={t}
                />
              ) : (
                <div className="rounded-2xl border border-hairline bg-surface-raised px-4 py-12 text-center text-[13px] text-muted">
                  {t('pages.membership.noPlans')}
                </div>
              ),
            },
            {
              id: 'recharge',
              label: t('pages.membership.tabs.recharge'),
              icon: Wallet,
              content: (
                <>
                  <WalletBalanceCard
                    availableCoins={availableCoins}
                    purchasedCoins={purchasedCoins}
                    bonusCoins={bonusCoins}
                  />
                  <WalletRechargePanel
                    orders={rechargeOrders}
                    stats={rechargeStats}
                    refreshing={walletRefreshing}
                    onChanged={refreshWallet}
                  />
                </>
              ),
            },
            {
              id: 'transactions',
              label: t('pages.membership.tabs.transactions'),
              icon: ReceiptText,
              content: <WalletTransactionsPanel transactions={transactions} />,
            },
          ]}
        />

        {combinedError && (
          <div className="rounded-xl border border-error/30 bg-error/8 px-4 py-3 text-[12px] text-error">
            {combinedError}
          </div>
        )}
      </div>
    </AppShell>
  );
}
