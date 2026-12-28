'use client';

import {
  type AdminBillingChargeState,
  type AdminRechargeOrderStatus,
  type AdminRechargePayType,
} from '@/lib/admin-api';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { AdminSearchInput } from '@/components/ui/admin-search';
import { AdminActiveFilters } from '@/components/ui/admin-filter-chips';
import { PageHeading, Figures, Segments } from '@/components/ui/workspace';
import { ReceiptText, ArrowLeftRight, LockKeyhole } from 'lucide-react';
import {
  PAGE_SIZE,
  WALLET_KIND_OPTIONS,
} from '@/components/billing/ledger-labels';
import {
  OrdersTable,
  TransactionsTable,
  ChargesTable,
  PaginationControls,
} from '@/components/billing/ledger-tables';
import { useBillingLedger } from '@/components/billing/use-billing-ledger';

export default function AdminBillingPage() {
  const {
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
  } = useBillingLedger();
  if (loading) return <AdminLoadingState label="加载账单中" />;
  return (
    <div className="desk-stack">
      <PageHeading
        title="账单管理"
        icon={ReceiptText}
        onRefresh={() => void load()}
        busy={refreshing}
      />
      {error && <AdminAlert tone="error">{error}</AdminAlert>}
      {summary && <Figures items={summary} />}
      <section className="desk-panel">
        <div className="desk-tabbar">
          <Segments
            label="账单分类"
            options={
              [
                {
                  id: 'transactions',
                  name: '余额流水',
                  icon: ArrowLeftRight,
                  count: transactionTotal,
                },
                {
                  id: 'orders',
                  name: '充值订单',
                  icon: ReceiptText,
                  count: orderTotal,
                },
                {
                  id: 'charges',
                  name: '解读费用',
                  icon: LockKeyhole,
                  count: chargeTotal,
                },
              ] as const
            }
            value={tab}
            onChange={setTab}
          />
        </div>
        <div className="desk-bar">
          <AdminSearchInput
            value={userId}
            onValueChange={(value) => {
              setUserId(value);
              resetPages();
            }}
            onClear={() => {
              setUserId('');
              resetPages();
            }}
            placeholder="按用户 ID 筛选"
            aria-label="用户 ID"
          />
          {tab === 'orders' && (
            <select
              aria-label="订单状态"
              value={orderStatus}
              onChange={(event) => {
                setOrderStatus(
                  event.target.value as 'all' | AdminRechargeOrderStatus,
                );
                resetPages();
              }}
            >
              <option value="all">全部订单</option>
              <option value="pending">待支付</option>
              <option value="paid">已支付</option>
              <option value="failed">失败</option>
            </select>
          )}
          {tab === 'orders' && (
            <select
              aria-label="支付方式"
              value={payType}
              onChange={(event) => {
                setPayType(event.target.value as 'all' | AdminRechargePayType);
                resetPages();
              }}
            >
              <option value="all">全部支付</option>
              <option value="alipay">支付宝</option>
              <option value="wechat">微信</option>
            </select>
          )}
          {tab === 'transactions' && (
            <select
              aria-label="流水类型"
              value={walletKind}
              onChange={(event) => {
                setWalletKind(event.target.value);
                resetPages();
              }}
            >
              {WALLET_KIND_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
          {tab === 'charges' && (
            <select
              aria-label="结算状态"
              value={chargeState}
              onChange={(event) => {
                setChargeState(
                  event.target.value as 'all' | AdminBillingChargeState,
                );
                resetPages();
              }}
            >
              <option value="all">全部结算</option>
              <option value="pending">待结算</option>
              <option value="charged">已结算</option>
            </select>
          )}
        </div>
        {activeFilterChips.length > 0 && (
          <div className="desk-chips">
            <AdminActiveFilters
              chips={activeFilterChips}
              onClear={clearAllFilters}
            />
          </div>
        )}
        {tab === 'orders' ? (
          <OrdersTable orders={orders} />
        ) : tab === 'transactions' ? (
          <TransactionsTable transactions={transactions} />
        ) : (
          <ChargesTable charges={charges} />
        )}
        <div className="desk-page">
          <PaginationControls
            page={
              tab === 'orders'
                ? orderPage
                : tab === 'transactions'
                  ? transactionPage
                  : chargePage
            }
            pageSize={PAGE_SIZE}
            total={
              tab === 'orders'
                ? orderTotal
                : tab === 'transactions'
                  ? transactionTotal
                  : chargeTotal
            }
            disabled={refreshing}
            onPageChange={
              tab === 'orders'
                ? setOrderPage
                : tab === 'transactions'
                  ? setTransactionPage
                  : setChargePage
            }
          />
        </div>
      </section>
    </div>
  );
}
