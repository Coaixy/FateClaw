'use client';

import {
  type AdminBillingRequestReservation,
  type AdminRechargeOrder,
  type AdminRechargeOrderStatus,
  type AdminWalletTransaction,
} from '@/lib/admin-api';
import { formatCoins, formatSignedCoins } from '@/lib/soft-currency';
import { AdminPagination } from '@/components/ui/admin-states';
import {
  AdminStatusBadge as StatusBadge,
  AdminCopyButton,
} from '@/components/ui/admin-controls';
import {
  formatDateTime,
  shortId,
  userLabel,
  rechargeStatusLabel,
  payTypeLabel,
  holdStateLabel,
  chargeStateLabel,
  walletKindLabel,
} from '@/components/billing/ledger-labels';

function OrderStatusBadge({ status }: { status: AdminRechargeOrderStatus }) {
  return (
    <StatusBadge
      tone={
        status === 'paid'
          ? 'success'
          : status === 'failed'
            ? 'error'
            : 'warning'
      }
    >
      {rechargeStatusLabel(status)}
    </StatusBadge>
  );
}

function ReservationStatusBadge({
  reservation,
}: {
  reservation: AdminBillingRequestReservation;
}) {
  if (reservation.charge_state === 'charged') {
    return <StatusBadge tone="success">已扣费</StatusBadge>;
  }
  if (reservation.hold_state === 'held') {
    return <StatusBadge tone="warning">冻结中</StatusBadge>;
  }
  return (
    <StatusBadge tone="neutral">
      {holdStateLabel(reservation.hold_state)}
    </StatusBadge>
  );
}

function EmptyRows({ colSpan, text }: { colSpan: number; text: string }) {
  return (
    <tr>
      <td
        colSpan={colSpan}
        className="px-4 py-12 text-center text-[13px] text-muted"
      >
        {text}
      </td>
    </tr>
  );
}

export function totalPages(total: number, pageSize: number) {
  return Math.max(1, Math.ceil(total / pageSize));
}

export function pageRangeLabel(page: number, pageSize: number, total: number) {
  if (total <= 0) return '0 / 0';
  const start = page * pageSize + 1;
  const end = Math.min((page + 1) * pageSize, total);
  return `${start}-${end} / ${total.toLocaleString('zh-CN')}`;
}

/**
 * 表格分页控件。
 *
 * 每个列表独立翻页，按钮保持 44px 以上点击高度，避免移动端误触。
 */
export function PaginationControls({
  page,
  pageSize,
  total,
  disabled,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  disabled: boolean;
  onPageChange: (page: number) => void;
}) {
  const maxPage = totalPages(total, pageSize);
  const canGoPrev = page > 0;
  const canGoNext = page + 1 < maxPage;

  return (
    <AdminPagination
      rangeLabel={pageRangeLabel(page, pageSize, total)}
      pageLabel={`${page + 1} / ${maxPage}`}
      canPrevious={canGoPrev}
      canNext={canGoNext}
      disabled={disabled}
      onPrevious={() => onPageChange(Math.max(0, page - 1))}
      onNext={() => onPageChange(Math.min(maxPage - 1, page + 1))}
    />
  );
}

function DataTable({ children }: { children: React.ReactNode }) {
  return (
    // 横向滚动 + 限高滚动容器：配合 sticky thead，长表格表头始终可见，
    // 窄屏下宽表横向滚动不撑破布局。
    <div className="desk-ledger">
      <table className="min-w-full border-separate border-spacing-0 text-left">
        {children}
      </table>
    </div>
  );
}

function TableHead({ children }: { children: React.ReactNode }) {
  return (
    // sticky 表头：随容器纵向滚动时钉在顶部；不透明背景避免行内容透出。
    <thead className="sticky top-0 z-10 bg-surface-card text-[11px] uppercase text-muted">
      <tr>{children}</tr>
    </thead>
  );
}

function HeadCell({ children }: { children: React.ReactNode }) {
  return (
    <th className="border-b border-hairline bg-surface-card px-4 py-2.5 font-medium">
      {children}
    </th>
  );
}

function BodyCell({
  label,
  children,
  adjusted,
  className = '',
}: {
  children: React.ReactNode;
  label: string;
  adjusted?: boolean;
  className?: string;
}) {
  return (
    <td
      data-label={label}
      data-adjusted={adjusted}
      className={`border-b border-hairline px-4 py-3 align-top text-[13px] ${className}`}
    >
      {children}
    </td>
  );
}

export function OrdersTable({ orders }: { orders: AdminRechargeOrder[] }) {
  return (
    <DataTable>
      <TableHead>
        <HeadCell>创建时间</HeadCell>
        <HeadCell>用户</HeadCell>
        <HeadCell>金额</HeadCell>
        <HeadCell>状态</HeadCell>
        <HeadCell>支付</HeadCell>
        <HeadCell>商户单号</HeadCell>
        <HeadCell>平台单号</HeadCell>
      </TableHead>
      <tbody>
        {orders.length === 0 ? (
          <EmptyRows colSpan={7} text="暂无充值订单" />
        ) : (
          orders.map((order) => (
            <tr
              data-ledger="OrdersTable"
              key={order.id}
              className="transition-colors last:[&_td]:border-b-0 hover:bg-canvas"
            >
              <BodyCell
                label="创建时间"
                className="whitespace-nowrap text-muted"
              >
                {formatDateTime(order.created_at)}
              </BodyCell>
              <BodyCell label="用户">
                <div className="font-medium">
                  {userLabel(order.user_phone, order.user_id)}
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted">
                  <span>{shortId(order.user_id)}</span>
                  {order.user_id && <AdminCopyButton text={order.user_id} />}
                </div>
              </BodyCell>
              <BodyCell
                label="金额"
                className="whitespace-nowrap font-semibold tabular-nums"
              >
                {formatCoins(order.amount_coins)}
              </BodyCell>
              <BodyCell label="状态">
                <OrderStatusBadge status={order.status} />
                <div className="mt-1 text-[11px] text-muted">
                  {order.credit_status === 'reconciliation_required'
                    ? '已收款，待人工对账'
                    : order.paid_at
                      ? formatDateTime(order.paid_at)
                      : '未入账'}
                </div>
              </BodyCell>
              <BodyCell label="支付" className="whitespace-nowrap">
                {payTypeLabel(order.pay_type)}
              </BodyCell>
              <BodyCell label="商户单号" className="font-mono text-[12px]">
                <span className="inline-flex items-center gap-1">
                  {shortId(order.trade_id)}
                  {order.trade_id ? (
                    <AdminCopyButton text={order.trade_id} />
                  ) : null}
                </span>
              </BodyCell>
              <BodyCell
                label="平台单号"
                className="font-mono text-[12px] text-muted"
              >
                <span className="inline-flex items-center gap-1">
                  {shortId(order.provider_trade_id)}
                  {order.provider_trade_id ? (
                    <AdminCopyButton text={order.provider_trade_id} />
                  ) : null}
                </span>
              </BodyCell>
            </tr>
          ))
        )}
      </tbody>
    </DataTable>
  );
}

export function TransactionsTable({
  transactions,
}: {
  transactions: AdminWalletTransaction[];
}) {
  return (
    <DataTable>
      <TableHead>
        <HeadCell>时间</HeadCell>
        <HeadCell>用户</HeadCell>
        <HeadCell>类型</HeadCell>
        <HeadCell>余额变动</HeadCell>
        <HeadCell>预留变动</HeadCell>
        <HeadCell>来源</HeadCell>
        <HeadCell>请求</HeadCell>
      </TableHead>
      <tbody>
        {transactions.length === 0 ? (
          <EmptyRows colSpan={7} text="暂无余额流水" />
        ) : (
          transactions.map((transaction) => (
            <tr
              data-ledger="TransactionsTable"
              key={transaction.id}
              className="transition-colors last:[&_td]:border-b-0 hover:bg-canvas"
            >
              <BodyCell label="时间" className="whitespace-nowrap text-muted">
                {formatDateTime(transaction.created_at)}
              </BodyCell>
              <BodyCell label="用户">
                <div className="font-medium">
                  {userLabel(transaction.user_phone, transaction.user_id)}
                </div>
                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted">
                  <span>{shortId(transaction.user_id)}</span>
                  <AdminCopyButton text={transaction.user_id} />
                </div>
              </BodyCell>
              <BodyCell label="类型" className="whitespace-nowrap">
                {walletKindLabel(transaction.kind)}
                {transaction.note ? (
                  <div className="mt-0.5 max-w-[220px] truncate text-[11px] text-muted">
                    {transaction.note}
                  </div>
                ) : null}
              </BodyCell>
              <BodyCell
                label="余额变动"
                className="whitespace-nowrap font-semibold tabular-nums"
              >
                <span
                  className={
                    transaction.amount_coins > 0 ? 'text-success' : 'text-ink'
                  }
                >
                  {formatSignedCoins(transaction.amount_coins)}
                </span>
              </BodyCell>
              <BodyCell
                label="预留变动"
                adjusted={transaction.reserved_delta_coins !== 0}
                className="whitespace-nowrap tabular-nums text-muted"
              >
                {formatSignedCoins(transaction.reserved_delta_coins)}
              </BodyCell>
              <BodyCell label="来源" className="whitespace-nowrap text-muted">
                {(
                  { purchased: '充值', bonus: '赠送', mixed: '混合' } as Record<
                    string,
                    string
                  >
                )[transaction.balance_source ?? ''] || '—'}
              </BodyCell>
              <BodyCell
                label="请求"
                className="font-mono text-[12px] text-muted"
              >
                <span className="inline-flex items-center gap-1">
                  {shortId(transaction.request_id)}
                  {transaction.request_id ? (
                    <AdminCopyButton text={transaction.request_id} />
                  ) : null}
                </span>
              </BodyCell>
            </tr>
          ))
        )}
      </tbody>
    </DataTable>
  );
}

export function ReservationsTable({
  reservations,
}: {
  reservations: AdminBillingRequestReservation[];
}) {
  return (
    <DataTable>
      <TableHead>
        <HeadCell>更新时间</HeadCell>
        <HeadCell>用户</HeadCell>
        <HeadCell>月份</HeadCell>
        <HeadCell>状态</HeadCell>
        <HeadCell>预留</HeadCell>
        <HeadCell>实扣</HeadCell>
        <HeadCell>Token</HeadCell>
        <HeadCell>请求</HeadCell>
      </TableHead>
      <tbody>
        {reservations.length === 0 ? (
          <EmptyRows colSpan={8} text="暂无计费预留" />
        ) : (
          reservations.map((reservation) => (
            <tr
              data-ledger="ReservationsTable"
              key={reservation.request_id}
              className="transition-colors last:[&_td]:border-b-0 hover:bg-canvas"
            >
              <BodyCell
                label="更新时间"
                className="whitespace-nowrap text-muted"
              >
                {formatDateTime(reservation.updated_at)}
              </BodyCell>
              <BodyCell label="用户" className="font-mono text-[12px]">
                <span className="inline-flex items-center gap-1">
                  {shortId(reservation.user_id)}
                  <AdminCopyButton text={reservation.user_id} />
                </span>
              </BodyCell>
              <BodyCell label="月份" className="whitespace-nowrap">
                {reservation.year_month}
              </BodyCell>
              <BodyCell label="状态">
                <ReservationStatusBadge reservation={reservation} />
                <div className="mt-1 text-[11px] text-muted">
                  {reservation.charge_state === 'charged'
                    ? holdStateLabel(reservation.hold_state)
                    : chargeStateLabel(reservation.charge_state)}
                </div>
              </BodyCell>
              <BodyCell
                label="预留"
                className="whitespace-nowrap font-semibold tabular-nums"
              >
                {formatCoins(reservation.reserved_coins)}
              </BodyCell>
              <BodyCell label="实扣" className="whitespace-nowrap tabular-nums">
                {formatCoins(reservation.actual_charge_coins)}
              </BodyCell>
              <BodyCell
                label="Token"
                className="whitespace-nowrap tabular-nums text-muted"
              >
                {reservation.total_overage_tokens.toLocaleString('zh-CN')}
              </BodyCell>
              <BodyCell
                label="请求"
                className="font-mono text-[12px] text-muted"
              >
                <span className="inline-flex items-center gap-1">
                  {shortId(reservation.request_id)}
                  {reservation.request_id ? (
                    <AdminCopyButton text={reservation.request_id} />
                  ) : null}
                </span>
              </BodyCell>
            </tr>
          ))
        )}
      </tbody>
    </DataTable>
  );
}
