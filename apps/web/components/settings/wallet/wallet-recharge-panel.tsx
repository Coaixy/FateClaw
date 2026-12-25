'use client';

import { Button, ChoiceGroup, IconButton, Input } from '@fateclaw/chat-ui/ui';
import { useReducer, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  RefreshCw,
  XCircle,
} from 'lucide-react';

import {
  billingApi,
  type RechargeOrder,
  type RechargePayType,
  type RechargeStats,
} from '@/features/billing/api';
import { useI18n } from '@/lib/i18n';
import { formatCoins } from '@/lib/soft-currency';

const AMOUNT_PRESETS = ['10', '30', '50'];
const PENDING_ORDER_VISIBLE_MS = 30 * 60 * 1000;
type RechargeStep = 'amount' | 'payment' | 'confirm';

function formatRechargeCoins(
  value: string | number | null | undefined,
  locale?: Parameters<typeof formatCoins>[1],
): string {
  const amount = Number(value || 0);
  return formatCoins(Number.isFinite(amount) ? amount : 0, locale);
}

function formatCoinsLabel(
  value: string | number | null | undefined,
  locale?: Parameters<typeof formatCoins>[1],
): string {
  return formatRechargeCoins(value, locale);
}

function statusLabel(
  status: RechargeOrder['status'],
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  switch (status) {
    case 'paid':
      return t('pages.wallet.paid');
    case 'failed':
      return t('pages.wallet.failed');
    case 'pending':
    default:
      return t('pages.wallet.pending');
  }
}

function statusIcon(status: RechargeOrder['status']) {
  if (status === 'paid') {
    return <CheckCircle2 size={13} className="text-success" />;
  }
  if (status === 'failed') {
    return <XCircle size={13} className="text-error" />;
  }
  return <RefreshCw size={13} className="text-muted" />;
}

function isFreshPendingOrder(order: RechargeOrder): boolean {
  if (order.status !== 'pending') return false;
  const createdAt = new Date(order.created_at).getTime();
  return Number.isFinite(createdAt)
    ? Date.now() - createdAt <= PENDING_ORDER_VISIBLE_MS
    : false;
}

/** 分步补充积分表单的草稿：金额、支付方式、当前步骤。 */
type FormState = {
  amount: string;
  payType: RechargePayType;
  step: RechargeStep;
};

type FormAction =
  | { type: 'setAmount'; amount: string }
  | { type: 'setPayType'; payType: RechargePayType }
  | { type: 'setStep'; step: RechargeStep };

/** 表单 reducer：金额 / 支付方式 / 步骤三个字段各自独立更新。 */
function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'setAmount':
      return { ...state, amount: action.amount };
    case 'setPayType':
      return { ...state, payType: action.payType };
    case 'setStep':
      return { ...state, step: action.step };
    default:
      return state;
  }
}

const FORM_INITIAL: FormState = {
  amount: '50',
  payType: 'alipay',
  step: 'amount',
};

/** 订单操作状态：下单中、正在同步的订单号、当前活跃订单。 */
type OrderState = {
  creating: boolean;
  syncingTradeId: string | null;
  activeOrder: RechargeOrder | null;
};

type OrderAction =
  | { type: 'createStart' }
  | { type: 'createDone' }
  | { type: 'syncStart'; tradeId: string }
  | { type: 'syncDone' }
  | { type: 'setActiveOrder'; order: RechargeOrder };

/** 订单 reducer：下单与同步各自的进行中标志，以及共享的活跃订单。 */
function orderReducer(state: OrderState, action: OrderAction): OrderState {
  switch (action.type) {
    case 'createStart':
      return { ...state, creating: true };
    case 'createDone':
      return { ...state, creating: false };
    case 'syncStart':
      return { ...state, syncingTradeId: action.tradeId };
    case 'syncDone':
      return { ...state, syncingTradeId: null };
    case 'setActiveOrder':
      return { ...state, activeOrder: action.order };
    default:
      return state;
  }
}

const ORDER_INITIAL: OrderState = {
  creating: false,
  syncingTradeId: null,
  activeOrder: null,
};

/**
 * 渲染补充积分面板。
 *
 * @param props.orders 最近补充积分订单。
 * @param props.stats 补充积分统计数据。
 * @param props.refreshing 是否正在刷新补充积分状态。
 * @param props.onChanged 补充积分订单变化后的刷新回调。
 * @returns 分步补充积分表单、待支付订单和可折叠历史订单。
 */
export function WalletRechargePanel({
  orders,
  stats,
  refreshing,
  onChanged,
}: {
  orders: RechargeOrder[];
  stats: RechargeStats | null;
  refreshing: boolean;
  onChanged: () => Promise<void> | void;
}) {
  const { formatNumber, locale, t } = useI18n();
  // 分步表单字段合并为一个 reducer；保留 amountCoins/payType/rechargeStep 读名。
  const [{ amount: amountCoins, payType, step: rechargeStep }, formDispatch] =
    useReducer(formReducer, FORM_INITIAL);
  // 订单操作状态合并为一个 reducer；保留 creating/syncingTradeId/activeOrder 读名。
  const [{ creating, syncingTradeId, activeOrder }, orderDispatch] = useReducer(
    orderReducer,
    ORDER_INITIAL,
  );
  // 历史订单展开（纯 UI 开关）与错误文案（表单校验与订单操作共享）各自保持轻量 useState。
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [error, setError] = useState('');

  const pendingOrder =
    activeOrder && isFreshPendingOrder(activeOrder)
      ? activeOrder
      : (orders.find(isFreshPendingOrder) ?? null);
  const collapsedOrders = orders.filter(
    (order) => order.status !== 'pending' || isFreshPendingOrder(order),
  );
  const shownOrders = ordersOpen ? orders : collapsedOrders.slice(0, 3);
  const amountNumber = Number(amountCoins);
  const amountValid = Number.isFinite(amountNumber) && amountNumber > 0;
  const payTypeLabel =
    payType === 'alipay' ? t('pages.wallet.alipay') : t('pages.wallet.wechat');
  const goToPayment = () => {
    if (!amountValid) {
      setError(t('pages.wallet.amountPositive'));
      return;
    }
    setError('');
    formDispatch({ type: 'setStep', step: 'payment' });
  };

  async function createOrder() {
    if (!amountValid) {
      setError(t('pages.wallet.amountPositive'));
      formDispatch({ type: 'setStep', step: 'amount' });
      return;
    }
    orderDispatch({ type: 'createStart' });
    setError('');
    try {
      const result = await billingApi.createRechargeOrder({
        amount_coins: amountCoins,
        pay_type: payType,
      });
      orderDispatch({ type: 'setActiveOrder', order: result.order });
      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('pages.wallet.createOrderFailed'),
      );
    } finally {
      orderDispatch({ type: 'createDone' });
    }
  }

  async function syncOrder(tradeId: string) {
    orderDispatch({ type: 'syncStart', tradeId });
    setError('');
    try {
      const order = await billingApi.syncRechargeOrder(tradeId);
      orderDispatch({ type: 'setActiveOrder', order });
      await onChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('pages.wallet.syncOrderFailed'),
      );
    } finally {
      orderDispatch({ type: 'syncDone' });
    }
  }

  return (
    <section className="ui-block">
      {rechargeStep === 'amount' && (
        <>
          <ChoiceGroup
            title={t('pages.wallet.chooseAmount')}
            value={amountCoins}
            options={AMOUNT_PRESETS.map((value) => ({
              value,
              label: formatCoins(Number(value), locale),
            }))}
            onChange={(amount) => formDispatch({ type: 'setAmount', amount })}
          />
          <label>
            <span className="mb-2 block text-sm">
              {t('pages.wallet.customAmount')}
            </span>
            <Input
              value={amountCoins}
              inputMode="decimal"
              placeholder={t('pages.wallet.amountPlaceholder')}
              onChange={(event) =>
                formDispatch({ type: 'setAmount', amount: event.target.value })
              }
            />
          </label>
          <Button type="button" onClick={goToPayment} disabled={!amountValid}>
            {t('pages.wallet.choosePayment')}
          </Button>
        </>
      )}
      {rechargeStep !== 'amount' && (
        <div className="flex justify-between gap-3">
          <span className="ui-muted">{t('pages.wallet.rechargeAmount')}</span>
          <span className="font-medium tabular-nums">
            {formatRechargeCoins(amountCoins, locale)}
          </span>
        </div>
      )}
      {rechargeStep === 'payment' && (
        <>
          <ChoiceGroup
            title={t('pages.wallet.payType')}
            value={payType}
            options={(['alipay', 'wechat'] as const).map((value) => ({
              value,
              label: t('pages.wallet.' + value),
            }))}
            onChange={(payType) =>
              formDispatch({ type: 'setPayType', payType })
            }
          />
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              type="button"
              onClick={() => formDispatch({ type: 'setStep', step: 'amount' })}
            >
              {t('letfate.previousStep')}
            </Button>
            <Button
              className="flex-1"
              type="button"
              onClick={() => formDispatch({ type: 'setStep', step: 'confirm' })}
            >
              {t('pages.wallet.confirmRecharge')}
            </Button>
          </div>
        </>
      )}
      {rechargeStep === 'confirm' && (
        <>
          <div className="flex justify-between gap-3">
            <span className="ui-muted">{t('pages.wallet.payType')}</span>
            <span className="font-medium">{payTypeLabel}</span>
          </div>
          <p className="ui-muted">{t('pages.wallet.paymentHint')}</p>
          <Button
            type="button"
            loading={creating}
            onClick={() => void createOrder()}
          >
            {t('pages.wallet.createOrder')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={creating}
            onClick={() => formDispatch({ type: 'setStep', step: 'payment' })}
          >
            {t('pages.wallet.backToPayment')}
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      {pendingOrder?.pay_url && (
        <div className="mx-4 mb-4 flex flex-col gap-3 rounded-xl border border-primary/25 bg-primary/8 px-3 py-3 sm:mx-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-primary">
              {t('pages.wallet.pendingOrder')}
            </div>
            <div className="mt-0.5 truncate font-mono text-sm font-medium">
              {pendingOrder.trade_id}
            </div>
            <div className="text-sm text-muted">
              {formatCoinsLabel(pendingOrder.amount_coins, locale)} ·{' '}
              {statusLabel(pendingOrder.status, t)}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={pendingOrder.pay_url}
              target="_blank"
              rel="noreferrer"
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-on-primary"
            >
              <ExternalLink size={12} />
              {t('pages.wallet.openCashier')}
            </a>
            <button
              type="button"
              onClick={() => void syncOrder(pendingOrder.trade_id)}
              disabled={syncingTradeId === pendingOrder.trade_id}
              className="flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-hairline px-3 text-sm text-muted hover:text-ink disabled:opacity-50"
            >
              <RefreshCw
                size={12}
                className={
                  syncingTradeId === pendingOrder.trade_id ? 'animate-spin' : ''
                }
              />
              {t('pages.wallet.syncPaid')}
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between gap-4 border-t border-hairline pt-2">
        <span className="ui-muted">
          {t('letfate.totalRecharge')} ·{' '}
          {formatCoins(stats?.total_recharge_coins ?? 0, locale)}
        </span>
        <IconButton
          label={t('pages.wallet.refreshRecharge')}
          disabled={refreshing}
          onClick={() => void onChanged()}
        >
          <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
        </IconButton>
      </div>
      {orders.length > 0 && (
        <div className="border-t border-hairline/60">
          <button
            type="button"
            onClick={() => setOrdersOpen((value) => !value)}
            className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-semibold text-ink transition-colors hover:bg-canvas/55 sm:px-5"
            aria-expanded={ordersOpen}
          >
            <span>{t('pages.wallet.historyOrders')}</span>
            <span className="flex items-center gap-2 text-sm font-normal text-muted">
              {t('pages.common.countOrders', {
                count: formatNumber(orders.length),
              })}
              <ChevronDown
                size={14}
                className={`transition-transform ${ordersOpen ? 'rotate-180' : ''}`}
              />
            </span>
          </button>
          <div className="divide-y divide-hairline/50 px-4 pb-3 sm:px-5">
            {shownOrders.map((order) => (
              <div
                key={order.id}
                className="flex items-center justify-between gap-3 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {statusIcon(order.status)}
                    <span className="truncate text-sm font-medium">
                      {formatCoinsLabel(order.amount_coins, locale)}
                    </span>
                    <span className="text-sm text-muted">
                      {statusLabel(order.status, t)}
                    </span>
                  </div>
                  <div className="mt-0.5 break-all text-sm text-muted">
                    {order.trade_id}
                  </div>
                </div>
                {order.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => void syncOrder(order.trade_id)}
                    disabled={syncingTradeId === order.trade_id}
                    className="shrink-0 rounded-lg border border-hairline px-2.5 py-1.5 text-sm text-muted hover:text-ink disabled:opacity-50"
                  >
                    {t('pages.common.refresh')}
                  </button>
                )}
              </div>
            ))}
            {!ordersOpen && orders.length > shownOrders.length && (
              <button
                type="button"
                onClick={() => setOrdersOpen(true)}
                className="h-9 w-full rounded-lg text-sm font-medium text-primary transition-colors hover:bg-primary/8"
              >
                {t('pages.wallet.expandAllOrders', {
                  count: formatNumber(orders.length),
                })}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
