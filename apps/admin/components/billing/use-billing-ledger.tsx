'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  admin,
  formatAdminErrorMessage,
  type AdminBillingChargeState,
  type AdminBillingHoldState,
  type AdminBillingRequestReservation,
  type AdminRechargeOrder,
  type AdminRechargeOrderStatus,
  type AdminRechargePayType,
  type AdminWalletTransaction,
  type GlobalStats,
} from '@/lib/admin-api';
import { toAdminDocumentHref } from '@/lib/admin-navigation';
import { useConfirm } from '@/lib/use-confirm';
import { useToast } from '@/lib/use-toast';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { type AdminFilterChipData } from '@/components/ui/admin-filter-chips';
import { Banknote, Clock3, CreditCard, WalletCards } from 'lucide-react';
import {
  rechargeStatusLabel,
  payTypeLabel,
  holdStateLabel,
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
  holdState: 'all' | AdminBillingHoldState;
  chargeState: 'all' | AdminBillingChargeState;
  orderPage: number;
  transactionPage: number;
  reservationPage: number;
}) {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams();
  params.set('tab', input.tab);
  if (input.userId.trim()) params.set('user_id', input.userId.trim());
  if (input.orderStatus !== 'all')
    params.set('order_status', input.orderStatus);
  if (input.payType !== 'all') params.set('pay_type', input.payType);
  if (input.walletKind !== 'all') params.set('wallet_kind', input.walletKind);
  if (input.holdState !== 'all') params.set('hold_state', input.holdState);
  if (input.chargeState !== 'all') {
    params.set('charge_state', input.chargeState);
  }
  if (input.orderPage > 0)
    params.set('order_page', String(input.orderPage + 1));
  if (input.transactionPage > 0) {
    params.set('wallet_page', String(input.transactionPage + 1));
  }
  if (input.reservationPage > 0) {
    params.set('reservation_page', String(input.reservationPage + 1));
  }
  const query = params.toString();
  window.history.replaceState(
    null,
    '',
    toAdminDocumentHref(`/billing${query ? `?${query}` : ''}`),
  );
}

export function useBillingLedger() {
  const { confirm } = useConfirm();
  const [showReconcile, setShowReconcile] = useState(false);
  const [tab, setTab] = useState<'transactions' | 'orders' | 'reservations'>(
    () =>
      readInitialOption(
        'tab',
        ['transactions', 'orders', 'reservations'],
        readInitialBillingQuery('order_status') ||
          readInitialBillingQuery('pay_type')
          ? 'orders'
          : readInitialBillingQuery('hold_state') ||
              readInitialBillingQuery('charge_state')
            ? 'reservations'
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
  const [reservations, setReservations] = useState<
    AdminBillingRequestReservation[]
  >([]);
  const [reservationTotal, setReservationTotal] = useState(0);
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
  const [holdState, setHoldState] = useState<'all' | AdminBillingHoldState>(
    () =>
      readInitialOption(
        'hold_state',
        ['all', 'none', 'held', 'released'],
        'all',
      ),
  );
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
  const [reservationPage, setReservationPage] = useState(() =>
    readInitialBillingPage('reservation_page'),
  );
  const [reconcileStaleMinutes, setReconcileStaleMinutes] = useState('');
  const [reconcileLimit, setReconcileLimit] = useState('');
  const [reconciling, setReconciling] = useState(false);
  const [reconcileMessage, setReconcileMessage] = useState('');
  const [reconcileRequestIds, setReconcileRequestIds] = useState<string[]>([]);

  // 用户 ID 筛选即时化：输入框即时回显（userId），但真正驱动服务端重查的是
  // 防抖后的值（400ms），避免逐字符打 4 个接口。查询语义不变——仍按 trim 后的
  // user_id 过滤三张表。
  const debouncedUserId = useDebouncedValue(userId, 400);
  const appliedUserId = debouncedUserId.trim() || undefined;

  const resetPages = useCallback(() => {
    setOrderPage(0);
    setTransactionPage(0);
    setReservationPage(0);
  }, []);

  // 生效筛选 chip 列：把当前 6 个筛选 state 派生成可单删的标签集合。
  // userId 用原始即时回显值展示（而非防抖值），保证用户刚输入就点 × 也能清掉。
  // 注意 holdState/chargeState 作用域在预留记录表，walletKind 在流水表，
  // 文案上用「维度名：值」显式区分，避免用户误以为某状态下拉影响全部三张表。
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
    if (tab === 'reservations' && holdState !== 'all') {
      chips.push({
        key: 'hold_state',
        label: `预留：${holdStateLabel(holdState)}`,
        onClear: () => {
          setHoldState('all');
          resetPages();
        },
      });
    }
    if (tab === 'reservations' && chargeState !== 'all') {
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
  }, [
    tab,
    chargeState,
    holdState,
    orderStatus,
    payType,
    resetPages,
    userId,
    walletKind,
  ]);

  const clearAllFilters = useCallback(() => {
    setUserId('');
    if (tab === 'orders') {
      setOrderStatus('all');
      setPayType('all');
    }
    if (tab === 'transactions') setWalletKind('all');
    if (tab === 'reservations') {
      setHoldState('all');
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
      const [nextStats, nextOrders, nextTransactions, nextReservations] =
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
          admin.billingReservations({
            user_id: appliedUserId,
            hold_state: holdState === 'all' ? undefined : holdState,
            charge_state: chargeState === 'all' ? undefined : chargeState,
            limit: PAGE_SIZE,
            offset: reservationPage * PAGE_SIZE,
          }),
        ]);

      if (latest.current !== requestId) return;
      setStats(nextStats);
      setOrders(nextOrders.orders);
      setOrderTotal(nextOrders.total);
      setTransactions(nextTransactions.transactions);
      setTransactionTotal(nextTransactions.total);
      setReservations(nextReservations.reservations);
      setReservationTotal(nextReservations.total);
    } catch (err) {
      if (latest.current !== requestId) return;
      const message = formatAdminErrorMessage(err, '加载失败');
      setError(message);
      // 加载/刷新失败时除顶部告警外再弹 toast，保证手动刷新有即时反馈。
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
    holdState,
    orderPage,
    orderStatus,
    payType,
    reservationPage,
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
      holdState,
      chargeState,
      orderPage,
      transactionPage,
      reservationPage,
    });
  }, [
    tab,
    chargeState,
    holdState,
    orderPage,
    orderStatus,
    payType,
    reservationPage,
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
        value: stats.pending_billing_reservations.toLocaleString('zh-CN'),
        sub: `冻结中 ${stats.held_billing_reservations.toLocaleString('zh-CN')} 条`,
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

  const handleReconcile = useCallback(async () => {
    const minutesText = reconcileStaleMinutes.trim();
    const limitText = reconcileLimit.trim();
    const minutes = minutesText ? Number(minutesText) : undefined;
    const limit = limitText ? Number(limitText) : undefined;
    if (minutes !== undefined && (!Number.isFinite(minutes) || minutes < 1)) {
      setReconcileMessage('冻结时长必须大于等于 1');
      toast('error', '冻结时长必须大于等于 1');
      return;
    }
    if (
      limit !== undefined &&
      (!Number.isInteger(limit) || limit < 1 || limit > 1000)
    ) {
      setReconcileMessage('处理上限必须是 1 到 1000 的整数');
      toast('error', '处理上限必须是 1 到 1000 的整数');
      return;
    }

    const ok = await confirm({
      title: '释放超时预留',
      message:
        '确认释放超过指定时长的冻结积分吗？此操作将改变对应用户的可用余额。',
      confirmLabel: '开始修复',
      variant: 'danger',
    });
    if (!ok) return;

    setReconciling(true);
    setReconcileMessage('');
    setReconcileRequestIds([]);
    try {
      const result = await admin.reconcileBillingReservations({
        stale_ms: minutes === undefined ? undefined : minutes * 60_000,
        limit,
      });
      const summaryText =
        result.released > 0
          ? `已释放 ${result.released.toLocaleString('zh-CN')} 条超时预留`
          : '没有需要修复的超时预留';
      setReconcileMessage(summaryText);
      setReconcileRequestIds(result.requestIds);
      toast('success', summaryText);
      await load();
    } catch (err) {
      const message = formatAdminErrorMessage(err, '修复超时预留失败');
      setReconcileMessage(message);
      toast('error', message);
    } finally {
      setReconciling(false);
    }
  }, [confirm, load, reconcileLimit, reconcileStaleMinutes, toast]);

  return {
    activeFilterChips,
    chargeState,
    clearAllFilters,
    error,
    handleReconcile,
    holdState,
    load,
    orderPage,
    orderStatus,
    orderTotal,
    orders,
    payType,
    reconcileLimit,
    reconcileMessage,
    reconcileRequestIds,
    reconcileStaleMinutes,
    reconciling,
    refreshing,
    reservationPage,
    reservationTotal,
    reservations,
    resetPages,
    setChargeState,
    setHoldState,
    setOrderPage,
    setOrderStatus,
    setPayType,
    setReconcileLimit,
    setReconcileStaleMinutes,
    setReservationPage,
    setShowReconcile,
    setTab,
    setTransactionPage,
    setUserId,
    setWalletKind,
    showReconcile,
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
