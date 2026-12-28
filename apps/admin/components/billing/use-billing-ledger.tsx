'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  admin,
  formatAdminErrorMessage,
  type AdminBillingChargeState,
  type AdminTurnCharge,
  type AdminRechargeOrder,
  type AdminRechargeOrderStatus,
  type AdminRechargePayType,
  type AdminWalletTransaction,
  type GlobalStats,
} from '@/lib/admin-api';
import { toAdminDocumentHref } from '@/lib/admin-navigation';
import { useToast } from '@/lib/use-toast';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { type AdminFilterChipData } from '@/components/ui/admin-filter-chips';
import { Banknote, Clock3, CreditCard, WalletCards } from 'lucide-react';
import {
  rechargeStatusLabel,
  payTypeLabel,
  chargeStateLabel,
  walletKindLabel,
  PAGE_SIZE,
  WALLET_KIND_OPTIONS,
} from '@/components/billing/ledger-labels';

function readInitialBillingQuery(name: string) {
  if (typeof window === 'undefined') return '';
  return new URLSearchParams(window.location.search).get(name) || '';
}

function readInitialBillingPage(name: string) {
  const value = Number(readInitialBillingQuery(name));
  return Number.isInteger(value) && value > 0 ? value - 1 : 0;
}

function readInitialOption<T extends string>(
  name: string,
  allowed: readonly T[],
  fallback: T,
) {
  const value = readInitialBillingQuery(name);
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function replaceBillingQuery(input: {
  tab: string;
  userId: string;
  orderStatus: 'all' | AdminRechargeOrderStatus;
  payType: 'all' | AdminRechargePayType;
  walletKind: string;
  chargeState: 'all' | AdminBillingChargeState;
  orderPage: number;
  transactionPage: number;
  chargePage: number;
}) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  params.set('tab', input.tab);
  if (input.userId.trim()) params.set('user_id', input.userId.trim());
  if (input.orderStatus !== 'all')
    params.set('order_status', input.orderStatus);
  if (input.payType !== 'all') params.set('pay_type', input.payType);
  if (input.walletKind !== 'all') params.set('wallet_kind', input.walletKind);
  if (input.chargeState !== 'all') {
    params.set('charge_state', input.chargeState);
  }
  if (input.orderPage > 0)
    params.set('order_page', String(input.orderPage + 1));
  if (input.transactionPage > 0) {
    params.set('wallet_page', String(input.transactionPage + 1));
  }
  if (input.chargePage > 0) {
    params.set('charge_page', String(input.chargePage + 1));
  }
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    toAdminDocumentHref(`/billing${query ? `?${query}` : ''}`),
  );
}

export function useBillingLedger() {
  const [tab, setTab] = useState<'transactions' | 'orders' | 'charges'>(() =>
    readInitialOption(
      'tab',
      ['transactions', 'orders', 'charges'],
      readInitialBillingQuery('order_status') ||
        readInitialBillingQuery('pay_type')
        ? 'orders'
        : readInitialBillingQuery('charge_state')
          ? 'charges'
          : 'transactions',
    ),
  );
  const { toast } = useToast();
  const [stats, setStats] = useState<GlobalStats | null>(null);
  const [orders, setOrders] = useState<AdminRechargeOrder[]>([]);
  const [orderTotal, setOrderTotal] = useState(0);
  const [transactions, setTransactions] = useState<AdminWalletTransaction[]>(
    [],
  );
  const [transactionTotal, setTransactionTotal] = useState(0);
  const [charges, setCharges] = useState<AdminTurnCharge[]>([]);
  const [chargeTotal, setChargeTotal] = useState(0);
  const [userId, setUserId] = useState(() =>
    readInitialBillingQuery('user_id'),
  );
  const [orderStatus, setOrderStatus] = useState<
    'all' | AdminRechargeOrderStatus
  >(() =>
    readInitialOption(
      'order_status',
      ['all', 'pending', 'paid', 'failed'],
      'all',
    ),
  );
  const [payType, setPayType] = useState<'all' | AdminRechargePayType>(() =>
    readInitialOption('pay_type', ['all', 'alipay', 'wechat'], 'all'),
  );
  const [walletKind, setWalletKind] = useState(() => {
    const value = readInitialBillingQuery('wallet_kind');
    return WALLET_KIND_OPTIONS.some((option) => option.value === value)
      ? value
      : 'all';
  });
  const [chargeState, setChargeState] = useState<
    'all' | AdminBillingChargeState
  >(() =>
    readInitialOption('charge_state', ['all', 'pending', 'charged'], 'all'),
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [orderPage, setOrderPage] = useState(() =>
    readInitialBillingPage('order_page'),
  );
  const [transactionPage, setTransactionPage] = useState(() =>
    readInitialBillingPage('wallet_page'),
  );
  const [chargePage, setChargePage] = useState(() =>
    readInitialBillingPage('charge_page'),
  );

  const debouncedUserId = useDebouncedValue(userId, 400);
  const appliedUserId = debouncedUserId.trim() || undefined;

  const resetPages = useCallback(() => {
    setOrderPage(0);
    setTransactionPage(0);
    setChargePage(0);
  }, []);

  const activeFilterChips: AdminFilterChipData[] = useMemo(() => {
    const chips: AdminFilterChipData[] = [];
    if (userId.trim()) {
      chips.push({
        key: 'user_id',
        label: `用户 ${userId.trim()}`,
        onClear: () => {
          setUserId('');
          resetPages();
        },
      });
    }
    if (tab === 'orders' && orderStatus !== 'all') {
      chips.push({
        key: 'order_status',
        label: `订单：${rechargeStatusLabel(orderStatus)}`,
        onClear: () => {
          setOrderStatus('all');
          resetPages();
        },
      });
    }
    if (tab === 'orders' && payType !== 'all') {
      chips.push({
        key: 'pay_type',
        label: `支付：${payTypeLabel(payType)}`,
        onClear: () => {
          setPayType('all');
          resetPages();
        },
      });
    }
    if (tab === 'transactions' && walletKind !== 'all') {
      chips.push({
        key: 'wallet_kind',
        label: `流水：${walletKindLabel(walletKind)}`,
        onClear: () => {
          setWalletKind('all');
          resetPages();
        },
      });
    }
    if (tab === 'charges' && chargeState !== 'all') {
      chips.push({
        key: 'charge_state',
        label: `结算：${chargeStateLabel(chargeState)}`,
        onClear: () => {
          setChargeState('all');
          resetPages();
        },
      });
    }
    return chips;
  }, [tab, chargeState, orderStatus, payType, resetPages, userId, walletKind]);

  const clearAllFilters = useCallback(() => {
    setUserId('');
    if (tab === 'orders') {
      setOrderStatus('all');
      setPayType('all');
    }
    if (tab === 'transactions') setWalletKind('all');
    if (tab === 'charges') {
      setChargeState('all');
    }
    resetPages();
  }, [resetPages, tab]);

  const latest = useRef(0);
  const load = useCallback(async () => {
    const requestId = ++latest.current;
    setRefreshing(true);
    setError('');
    try {
      const [nextStats, nextOrders, nextTransactions, nextCharges] =
        await Promise.all([
          admin.stats({ rechargeRange: '30d' }),
          admin.rechargeOrders({
            user_id: appliedUserId,
            status: orderStatus === 'all' ? undefined : orderStatus,
            pay_type: payType === 'all' ? undefined : payType,
            limit: PAGE_SIZE,
            offset: orderPage * PAGE_SIZE,
          }),
          admin.walletTransactions({
            user_id: appliedUserId,
            kind: walletKind === 'all' ? undefined : walletKind,
            limit: PAGE_SIZE,
            offset: transactionPage * PAGE_SIZE,
          }),
          admin.billingCharges({
            user_id: appliedUserId,
            charge_state: chargeState === 'all' ? undefined : chargeState,
            limit: PAGE_SIZE,
            offset: chargePage * PAGE_SIZE,
          }),
        ]);

      if (latest.current !== requestId) return;
      setStats(nextStats);
      setOrders(nextOrders.orders);
      setOrderTotal(nextOrders.total);
      setTransactions(nextTransactions.transactions);
      setTransactionTotal(nextTransactions.total);
      setCharges(nextCharges.charges);
      setChargeTotal(nextCharges.total);
    } catch (err) {
      if (latest.current !== requestId) return;
      const message = formatAdminErrorMessage(err, '加载失败');
      setError(message);
      toast('error', message);
    } finally {
      if (latest.current === requestId) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [
    appliedUserId,
    chargeState,
    orderPage,
    orderStatus,
    payType,
    chargePage,
    transactionPage,
    walletKind,
    toast,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    replaceBillingQuery({
      tab,
      userId,
      orderStatus,
      payType,
      walletKind,
      chargeState,
      orderPage,
      transactionPage,
      chargePage,
    });
  }, [
    tab,
    chargeState,
    orderPage,
    orderStatus,
    payType,
    chargePage,
    transactionPage,
    userId,
    walletKind,
  ]);

  const summary = useMemo(() => {
    if (!stats) return null;
    return [
      {
        icon: Banknote,
        label: '近 30 天收入',
        value: stats.recharge_period.total_recharge_coins.toLocaleString(
          'zh-CN',
          { minimumFractionDigits: 2, maximumFractionDigits: 2 },
        ),
        unit: '积分',
        sub: `${stats.recharge_period.paid_orders} 笔 / ${stats.recharge_period.paid_users} 人`,
      },
      {
        icon: CreditCard,
        label: '待支付订单',
        value: stats.pending_recharge_orders.toLocaleString('zh-CN'),
        sub: `失败 ${stats.failed_recharge_orders.toLocaleString('zh-CN')} 笔`,
      },
      {
        icon: Clock3,
        label: '待结算请求',
        value: stats.pending_charges.toLocaleString('zh-CN'),
        sub: `费用占用中 ${stats.active_holds.toLocaleString('zh-CN')} 条`,
      },
      {
        icon: WalletCards,
        label: '用户可用余额',
        value: stats.total_available_coins.toLocaleString('zh-CN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
        unit: '积分',
        sub: `负余额用户 ${stats.negative_balance_users.toLocaleString('zh-CN')} 人`,
      },
    ];
  }, [stats]);

  return {
    activeFilterChips,
    chargeState,
    clearAllFilters,
    error,
    load,
    orderPage,
    orderStatus,
    orderTotal,
    orders,
    payType,
    refreshing,
    chargePage,
    chargeTotal,
    charges,
    resetPages,
    setChargeState,
    setOrderPage,
    setOrderStatus,
    setPayType,
    setChargePage,
    setTab,
    setTransactionPage,
    setUserId,
    setWalletKind,
    summary,
    tab,
    transactionPage,
    transactionTotal,
    transactions,
    userId,
    loading,
    walletKind,
  };
}
