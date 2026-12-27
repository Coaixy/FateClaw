'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BottomSheet, Button, IconButton } from '@fateclaw/chat-ui/ui';
import { User as UserIcon } from 'lucide-react';

import { useAuth } from '@/features/auth/hooks/use-auth';
import { UsagePanel } from '@/components/billing/usage-panel';
import { getUserIdentityLabel } from '@/lib/user-identity';
import { UserMenuDropdown } from '@/components/user-menu-dropdown';
import { useBillingSnapshot } from '@/features/billing/hooks/use-billing-snapshot';
import { STAGE_GUEST_CHAT } from '@/features/chat/login-handoff';
import { buildLoginHref } from '@/lib/auth-redirect';
import { useI18n } from '@/lib/i18n';
import { formatCoins } from '@/lib/soft-currency';

function formatBalanceAmount(
  coins: number,
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string,
): string {
  const amount = Number.isFinite(coins) ? coins : 0;
  return formatNumber(amount, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function AvatarBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span className="ui-avatar">
      <UserIcon size={compact ? 17 : 18} strokeWidth={1.75} />
    </span>
  );
}

function BillingPillSkeleton({ compact = false }: { compact?: boolean }) {
  const pillClass = compact ? 'h-7 w-[128px]' : 'h-9 w-[152px]';
  const dotClass = compact ? 'h-1.5 w-1.5' : 'h-2 w-2';

  return (
    <div
      className={`${pillClass} inline-flex items-center gap-2 rounded-full border border-hairline/60 bg-surface-card/80 px-3 backdrop-blur-sm`}
      aria-hidden="true"
    >
      <span
        className={`${dotClass} shrink-0 animate-pulse rounded-full bg-primary/25`}
      />
      <span className="h-2.5 flex-1 animate-pulse rounded-full bg-muted/12" />
    </div>
  );
}

function TopBarSkeleton({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const avatarClass = compact ? 'h-7 w-7' : 'h-9 w-9';

  return (
    <div
      className="flex min-w-0 items-center gap-2"
      role="status"
      aria-label={t('topBar.loadingUser')}
    >
      <span className="sr-only">{t('topBar.loadingUser')}</span>
      <BillingPillSkeleton compact={compact} />
      <div
        className={`${avatarClass} shrink-0 animate-pulse rounded-full border border-primary/15 bg-primary/10`}
        aria-hidden="true"
      />
    </div>
  );
}

/**
 * 渲染全局右上角用户入口（余额胶囊 + 头像菜单）。
 *
 * @param compact 是否使用移动端紧凑尺寸。
 * @param onLogout 用户点击退出登录时的回调。
 * @returns 登录入口、用户菜单或加载骨架；加载骨架用于避免刷新时右上角空白闪烁。
 */
export function TopBar({
  compact = false,
  personal = false,
  onLogout,
}: {
  compact?: boolean;
  personal?: boolean;
  onLogout: () => void;
}) {
  const { formatNumber, locale, t } = useI18n();
  const { user, loading } = useAuth();
  const router = useRouter();
  const {
    status,
    loading: billingLoading,
    refreshing,
    refresh,
  } = useBillingSnapshot();
  const [menuOpen, setMenuOpen] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const [accountSheet, setAccountSheet] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen && !usageOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current?.contains(e.target as Node)) return;
      setMenuOpen(false);
      setUsageOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        setUsageOpen(false);
        containerRef.current
          ?.querySelector<HTMLButtonElement>('button[aria-expanded=true]')
          ?.focus();
      }
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('mousedown', onDocClick);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('mousedown', onDocClick);
    };
  }, [menuOpen, usageOpen]);

  if (loading)
    return personal ? (
      <span
        className="ui-avatar"
        role="status"
        aria-label={t('common.loading')}
      />
    ) : (
      <TopBarSkeleton compact={compact} />
    );

  if (!user)
    return (
      <Button
        variant="secondary"
        type="button"
        className="rounded-full px-4 text-[14px]"
        onClick={() => {
          if (
            window.dispatchEvent(
              new Event(STAGE_GUEST_CHAT, { cancelable: true }),
            )
          )
            router.push(buildLoginHref());
        }}
      >
        {t('common.login')}
      </Button>
    );

  const balanceCoins = status?.available_coins ?? null;

  const balanceLabel =
    balanceCoins === null
      ? '—'
      : formatBalanceAmount(balanceCoins, formatNumber);
  const dropdownBalanceLabel =
    billingLoading || balanceCoins === null
      ? `${t('common.loading')}…`
      : t('topBar.dropdownBalanceAvailable', {
          balance: formatCoins(balanceCoins, locale),
        });
  const account = (menuOpen || accountSheet) && (
    <UserMenuDropdown
      sheet={accountSheet}
      user={{ phone: user.phone_masked ?? user.phone }}
      balanceLabel={dropdownBalanceLabel}
      avatar={<AvatarBadge />}
      onNavigate={() => {
        setMenuOpen(false);
        setAccountSheet(false);
      }}
      onLogout={() => {
        setMenuOpen(false);
        setAccountSheet(false);
        onLogout();
      }}
    />
  );
  return (
    <div ref={containerRef} className="flex min-w-0 items-center gap-2">
      {/* 用量和余额 */}
      {!personal && (
        <div className="ui-balance relative min-w-0">
          {billingLoading ? (
            <div role="status" aria-label={t('topBar.loadingBalance')}>
              <span className="sr-only">{t('topBar.loadingBalance')}</span>
              <BillingPillSkeleton compact={compact} />
            </div>
          ) : (
            <button
              onClick={() => {
                setUsageOpen((v) => !v);
                setMenuOpen(false);
              }}
              className="ui-row text-muted"
              aria-label={
                balanceCoins === null
                  ? t('topBar.balanceLoading')
                  : t('topBar.availableBalanceValue', {
                      amount: formatBalanceAmount(balanceCoins, formatNumber),
                    })
              }
              aria-expanded={usageOpen}
            >
              <span className="whitespace-nowrap font-medium">
                {t('topBar.availableBalance')}
              </span>
              <span className="tabular-nums font-medium">{balanceLabel}</span>
            </button>
          )}
          {!billingLoading && usageOpen && (
            <div
              className={`z-50 mt-2 origin-top-right overflow-hidden rounded-xl border border-hairline/60 bg-surface-raised/95 shadow-xl backdrop-blur-xl animate-scale-in ${
                compact
                  ? 'fixed right-3 top-14 w-[min(340px,calc(100vw-1.5rem))] max-h-[calc(100dvh-4.5rem)] overflow-y-auto'
                  : 'absolute right-0 top-full'
              }`}
            >
              <UsagePanel
                status={status}
                refreshing={refreshing}
                onRefresh={refresh}
                onNavigate={() => setUsageOpen(false)}
              />
            </div>
          )}
        </div>
      )}

      {/* 头像 + 菜单 */}
      <div className="relative">
        <IconButton
          label={t('topBar.personalMenu')}
          aria-expanded={menuOpen || accountSheet}
          onClick={() => {
            if (personal && window.matchMedia('(max-width: 767px)').matches)
              setAccountSheet(true);
            else setMenuOpen((v) => !v);
            setUsageOpen(false);
          }}
        >
          <AvatarBadge compact={compact} />
        </IconButton>

        {menuOpen && account}
        {accountSheet && (
          <BottomSheet
            open
            aria-label={t('topBar.personalMenu')}
            title={
              <span className="ui-account-title">
                <AvatarBadge />
                {getUserIdentityLabel(
                  { phone: user.phone_masked ?? user.phone },
                  locale,
                )}
              </span>
            }
            closeLabel={t('letfate.close')}
            onClose={() => setAccountSheet(false)}
          >
            {account}
          </BottomSheet>
        )}
      </div>
    </div>
  );
}
