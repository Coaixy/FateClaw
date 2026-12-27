'use client';

import {
  type AdminBillingChargeState,
  type AdminBillingHoldState,
  type AdminRechargeOrderStatus,
  type AdminRechargePayType,
} from '@/lib/admin-api';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { AdminSearchInput } from '@/components/ui/admin-search';
import { AdminActiveFilters } from '@/components/ui/admin-filter-chips';
import {
  PageHeading,
  Figures,
  Segments,
  SidePanel,
} from '@/components/ui/workspace';
import { ReconcileSection } from '@/components/billing/ReconcileSection';
import { ReceiptText, Scale, ArrowLeftRight, LockKeyhole } from 'lucide-react';
import {
  PAGE_SIZE,
  WALLET_KIND_OPTIONS,
} from '@/components/billing/ledger-labels';
import {
  OrdersTable,
  TransactionsTable,
  ReservationsTable,
  PaginationControls,
} from '@/components/billing/ledger-tables';
import { useBillingLedger } from '@/components/billing/use-billing-ledger';

export default function AdminBillingPage() {
  const {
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
  } = useBillingLedger();
  if (loading) return <AdminLoadingState label="加载账单中" />;
  return (
    <div className="desk-stack">
      <PageHeading
        title="账单管理"
        icon={ReceiptText}
        onRefresh={() => void load()}
        busy={refreshing}
      >
        <button className="desk-button" onClick={() => setShowReconcile(true)}>
          <Scale size={16} />
          手动对账
        </button>
      </PageHeading>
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
                  id: 'reservations',
                  name: '计费预留',
                  icon: LockKeyhole,
                  count: reservationTotal,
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
          {tab === 'reservations' && (
            <select
              aria-label="预留状态"
              value={holdState}
              onChange={(event) => {
                setHoldState(
                  event.target.value as 'all' | AdminBillingHoldState,
                );
                resetPages();
              }}
            >
              <option value="all">全部预留</option>
              <option value="none">未冻结</option>
              <option value="held">冻结中</option>
              <option value="released">已释放</option>
            </select>
          )}
          {tab === 'reservations' && (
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
              <option value="charged">已扣费</option>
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
          <ReservationsTable reservations={reservations} />
        )}
        <div className="desk-page">
          <PaginationControls
            page={
              tab === 'orders'
                ? orderPage
                : tab === 'transactions'
                  ? transactionPage
                  : reservationPage
            }
            pageSize={PAGE_SIZE}
            total={
              tab === 'orders'
                ? orderTotal
                : tab === 'transactions'
                  ? transactionTotal
                  : reservationTotal
            }
            disabled={refreshing}
            onPageChange={
              tab === 'orders'
                ? setOrderPage
                : tab === 'transactions'
                  ? setTransactionPage
                  : setReservationPage
            }
          />
        </div>
      </section>
      {showReconcile && (
        <SidePanel title="手动对账" onClose={() => setShowReconcile(false)}>
          {' '}
          <ReconcileSection
            staleMinutes={reconcileStaleMinutes}
            limit={reconcileLimit}
            busy={reconciling}
            message={reconcileMessage}
            requestIds={reconcileRequestIds}
            onStaleMinutesChange={setReconcileStaleMinutes}
            onLimitChange={setReconcileLimit}
            onRun={() => void handleReconcile()}
          />
        </SidePanel>
      )}
    </div>
  );
}
