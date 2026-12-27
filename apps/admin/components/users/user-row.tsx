'use client';

import { type AdminUser } from '@/lib/admin-api';
import { toAdminDocumentHref } from '@/lib/admin-navigation';
import { formatCoins, formatSignedCoins } from '@/lib/soft-currency';
import { SidePanel, Segments } from '@/components/ui/workspace';
import { AdminCopyButton } from '@/components/ui/admin-controls';
import { BalanceGrantList } from '@/components/users/BalanceGrantList';
import {
  Activity,
  AlertTriangle,
  ChevronRight,
  Coins,
  Smartphone,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MessageSquare,
  ShieldCheck,
  Trash2,
  UserRound,
  WalletCards,
} from 'lucide-react';
import { useUserControls } from './use-user-controls';

export function fmt(n: number) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return n.toLocaleString();
}

function formatDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function shortDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
  });
}

function displayUser(user: AdminUser) {
  return user.phone || user.id;
}

function totalTokens(user: AdminUser) {
  return user.usage.total_tokens;
}

function WalletMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-surface-card px-3 py-2.5">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="mt-1 text-[15px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function UsageMetric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-muted">{label}</div>
      <div className="mt-0.5 text-[13px] font-medium tabular-nums">{value}</div>
    </div>
  );
}

export function UserRow({
  user,
  canManageUsers,
  onRefresh,
}: {
  user: AdminUser;
  canManageUsers: boolean;
  onRefresh: () => void | Promise<void>;
}) {
  const {
    adjustingBalance,
    balanceDelta,
    balanceGrants,
    balanceGrantsLoading,
    balanceNote,
    bonusAmount,
    bonusExpiresAt,
    bonusNote,
    clearingLogs,
    collapse,
    confirmClearLogs,
    confirmDelete,
    deleting,
    detail,
    expanded,
    grantingBonus,
    handleAdjustBalance,
    handleClearLogs,
    handleDelete,
    handleGrantBonus,
    handleResetPassword,
    includeExhaustedGrants,
    loading,
    meaningfulTransactions,
    msg,
    resetPassword,
    resetPasswordConfirm,
    resettingPassword,
    section,
    setBalanceDelta,
    setBalanceNote,
    setBonusAmount,
    setBonusExpiresAt,
    setBonusNote,
    setConfirmClearLogs,
    setConfirmDelete,
    setIncludeExhaustedGrants,
    setResetPassword,
    setResetPasswordConfirm,
    setSection,
    setShowResetPassword,
    showResetPassword,
    toggle,
  } = useUserControls({ user, canManageUsers, onRefresh });
  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        className="desk-user-line"
      >
        <span className="desk-identity">
          <i>
            <UserRound size={17} />
          </i>
          <span>
            {displayUser(user)}
            <small>{user.id.slice(0, 10)}</small>
          </span>
        </span>
        <span>{shortDate(user.created_at)}</span>
        <span>
          {formatCoins(user.available_coins)}
          <small>本月消费 {formatCoins(user.monthly_charged_coins)}</small>
        </span>
        <span>
          {fmt(user.usage.total_messages)}
          <small>今日 {fmt(user.usage.today_messages)} 条</small>
        </span>
        <span>{fmt(totalTokens(user))}</span>
        <ChevronRight size={16} />
      </button>
      {expanded && (
        <SidePanel title={displayUser(user)} onClose={collapse}>
          {loading ? (
            <div className="flex justify-center py-8">
              <Loader2 size={16} className="animate-spin text-muted" />
            </div>
          ) : detail ? (
            <div className="space-y-5">
              {/* 身份信息条：展示完整 ID / 手机号，各自带一键复制（行头是 button，不能嵌套 button，故复制按钮放在此处） */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-hairline bg-surface-card px-3 py-2 text-[12px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="text-muted">ID</span>
                  <span className="truncate font-mono text-ink">{user.id}</span>
                  <AdminCopyButton text={user.id} />
                </div>
                {user.phone && (
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="text-muted">手机号</span>
                    <span className="truncate font-mono text-ink">
                      {user.phone}
                    </span>
                    <AdminCopyButton text={user.phone} />
                  </div>
                )}
              </div>

              {msg && (
                <div className="rounded-lg border border-hairline bg-surface-card px-3 py-2 text-[12px] text-muted">
                  {msg}
                </div>
              )}

              <Segments
                label="用户详情"
                options={
                  [
                    { id: 'balance', name: '账户余额', icon: WalletCards },
                    { id: 'activity', name: '用量与流水', icon: Activity },
                    { id: 'settings', name: '账号管理', icon: ShieldCheck },
                  ] as const
                }
                value={section}
                onChange={setSection}
              />
              <div className="desk-user-detail">
                {section === 'balance' && (
                  <div className="space-y-5">
                    <section className="border-b border-hairline pb-4">
                      <div className="grid gap-2 text-[12px] text-muted sm:grid-cols-2">
                        <span>本月 Token {fmt(user.monthly_tokens_used)}</span>
                        <span>
                          本月模型扣费 {formatCoins(user.monthly_charged_coins)}
                        </span>
                      </div>
                    </section>

                    <section className="border-b border-hairline pb-4">
                      <div className="mb-3 flex items-center gap-2">
                        <WalletCards size={14} className="text-muted" />
                        <h4 className="text-[13px] font-semibold">账户余额</h4>
                      </div>
                      <div className="mb-3 grid overflow-hidden rounded-lg border border-hairline bg-hairline [gap:1px] sm:grid-cols-3">
                        <WalletMetric
                          label="充值"
                          value={formatCoins(detail.user.purchased_coins)}
                        />
                        <WalletMetric
                          label="赠送"
                          value={formatCoins(detail.user.bonus_coins)}
                        />
                        <WalletMetric
                          label="可用"
                          value={formatCoins(detail.user.available_coins)}
                        />
                      </div>

                      {canManageUsers && (
                        <>
                          <div className="grid gap-2 lg:grid-cols-[180px_minmax(0,1fr)_auto] lg:items-end">
                            <label className="min-w-0">
                              <span className="mb-1 block text-[12px] text-muted">
                                调整金额（积分）
                              </span>
                              <input
                                type="number"
                                step="0.01"
                                value={balanceDelta}
                                onChange={(e) =>
                                  setBalanceDelta(e.target.value)
                                }
                                placeholder="正数增加，负数扣减"
                                className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 text-[13px] outline-none focus:border-hairline"
                              />
                            </label>
                            <label className="min-w-0">
                              <span className="mb-1 block text-[12px] text-muted">
                                备注
                              </span>
                              <input
                                type="text"
                                value={balanceNote}
                                onChange={(e) => setBalanceNote(e.target.value)}
                                placeholder="例如：人工充值 100"
                                className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 text-[13px] outline-none focus:border-hairline"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={handleAdjustBalance}
                              disabled={adjustingBalance}
                              className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-[13px] font-medium text-on-primary transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {adjustingBalance && (
                                <Loader2 size={12} className="animate-spin" />
                              )}
                              调整余额
                            </button>
                          </div>

                          <div className="mt-4 border-t border-hairline pt-3">
                            <div className="mb-2 text-[12px] font-medium text-muted">
                              赠送余额
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 lg:items-end">
                              <label className="min-w-0">
                                <span className="mb-1 block text-[12px] text-muted">
                                  金额（积分）
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  value={bonusAmount}
                                  onChange={(e) =>
                                    setBonusAmount(e.target.value)
                                  }
                                  placeholder="正数"
                                  className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 text-[13px] outline-none focus:border-hairline"
                                />
                              </label>
                              <label className="min-w-0">
                                <span className="mb-1 block text-[12px] text-muted">
                                  备注
                                </span>
                                <input
                                  type="text"
                                  value={bonusNote}
                                  onChange={(e) => setBonusNote(e.target.value)}
                                  placeholder="例如：活动补偿"
                                  className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 text-[13px] outline-none focus:border-hairline"
                                />
                              </label>
                              <label className="min-w-0">
                                <span className="mb-1 block text-[12px] text-muted">
                                  过期日
                                </span>
                                <input
                                  type="date"
                                  value={bonusExpiresAt}
                                  onChange={(e) =>
                                    setBonusExpiresAt(e.target.value)
                                  }
                                  className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 text-[13px] outline-none focus:border-hairline"
                                />
                              </label>
                              <button
                                type="button"
                                onClick={handleGrantBonus}
                                disabled={grantingBonus}
                                className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-hairline px-4 text-[13px] font-medium text-ink transition-opacity hover:bg-surface-card disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                {grantingBonus && (
                                  <Loader2 size={12} className="animate-spin" />
                                )}
                                发放赠送
                              </button>
                            </div>
                          </div>
                        </>
                      )}

                      <BalanceGrantList
                        grants={balanceGrants}
                        loading={balanceGrantsLoading}
                        includeExhausted={includeExhaustedGrants}
                        onIncludeExhaustedChange={setIncludeExhaustedGrants}
                      />
                    </section>
                  </div>
                )}
                {section === 'activity' && (
                  <div className="space-y-5">
                    <section className="border-b border-hairline pb-4">
                      <div className="mb-3 flex items-center gap-2">
                        <Activity size={14} className="text-muted" />
                        <h4 className="text-[13px] font-semibold">用量统计</h4>
                      </div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 ">
                        <UsageMetric
                          label="总消息"
                          value={fmt(detail.usage.total_messages)}
                        />
                        <UsageMetric
                          label="今日消息"
                          value={fmt(detail.usage.today_messages)}
                        />
                        <UsageMetric
                          label="总输入"
                          value={fmt(detail.usage.total_input_tokens)}
                        />
                        <UsageMetric
                          label="总输出"
                          value={fmt(detail.usage.total_output_tokens)}
                        />
                        <UsageMetric
                          label="今日输入"
                          value={fmt(detail.usage.today_input_tokens)}
                        />
                        <UsageMetric
                          label="今日输出"
                          value={fmt(detail.usage.today_output_tokens)}
                        />
                      </div>
                    </section>

                    <section>
                      <div className="mb-2 flex items-center gap-2">
                        <Coins size={14} className="text-muted" />
                        <h4 className="text-[13px] font-semibold">最近流水</h4>
                      </div>
                      {meaningfulTransactions.length > 0 ? (
                        <div className="divide-y divide-hairline">
                          {meaningfulTransactions.map((tx) => (
                            <div
                              key={tx.id}
                              className="grid gap-2 py-2 text-[12px] sm:grid-cols-[minmax(0,1fr)_120px]"
                            >
                              <div className="min-w-0">
                                <div className="truncate font-medium">
                                  {tx.note || tx.kind}
                                </div>
                                <div className="mt-0.5 text-[11px] text-muted">
                                  {formatDate(tx.created_at)}
                                </div>
                              </div>
                              <div
                                className={`font-mono tabular-nums sm:text-right ${
                                  tx.amount_coins > 0
                                    ? 'text-success'
                                    : 'text-error'
                                }`}
                              >
                                {formatSignedCoins(tx.amount_coins)}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[13px] text-muted">暂无可展示流水</p>
                      )}
                    </section>
                  </div>
                )}
                {section === 'settings' && (
                  <aside className="space-y-5">
                    {canManageUsers && (
                      <>
                        <section className="border-b border-hairline pb-4">
                          <div className="mb-3 flex items-center gap-2">
                            <KeyRound size={14} className="text-muted" />
                            <h4 className="text-[13px] font-semibold">
                              密码管理
                            </h4>
                          </div>
                          <div className="grid gap-2">
                            <label className="min-w-0">
                              <span className="mb-1 block text-[12px] text-muted">
                                新密码
                              </span>
                              <div className="relative">
                                <input
                                  type={showResetPassword ? 'text' : 'password'}
                                  value={resetPassword}
                                  onChange={(event) =>
                                    setResetPassword(event.target.value)
                                  }
                                  placeholder="至少 8 位"
                                  className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 pr-9 text-[13px] outline-none focus:border-hairline"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowResetPassword((current) => !current)
                                  }
                                  className="absolute right-1 top-1/2 inline-flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted hover:text-ink"
                                  aria-label={
                                    showResetPassword ? '隐藏密码' : '显示密码'
                                  }
                                >
                                  {showResetPassword ? (
                                    <EyeOff size={13} />
                                  ) : (
                                    <Eye size={13} />
                                  )}
                                </button>
                              </div>
                            </label>
                            <label className="min-w-0">
                              <span className="mb-1 block text-[12px] text-muted">
                                确认新密码
                              </span>
                              <input
                                type={showResetPassword ? 'text' : 'password'}
                                value={resetPasswordConfirm}
                                onChange={(event) =>
                                  setResetPasswordConfirm(event.target.value)
                                }
                                placeholder="再次输入"
                                className="h-9 w-full rounded-md border border-hairline bg-canvas px-2.5 text-[13px] outline-none focus:border-hairline"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() => void handleResetPassword()}
                              disabled={resettingPassword}
                              className="inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-hairline px-4 text-[13px] font-medium text-ink transition-opacity hover:bg-surface-card disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {resettingPassword ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <KeyRound size={12} />
                              )}
                              重置密码
                            </button>
                          </div>
                        </section>
                      </>
                    )}

                    <section className="border-b border-hairline pb-4">
                      <div className="mb-3 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <Smartphone size={14} className="text-muted" />
                          <h4 className="text-[13px] font-semibold">
                            绑定账号
                          </h4>
                        </div>
                        <span className="text-[12px] text-muted">
                          {detail.accounts.length} 个
                        </span>
                      </div>
                      {detail.accounts.length === 0 ? (
                        <p className="text-[13px] text-muted">无绑定账号</p>
                      ) : (
                        <div className="divide-y divide-hairline">
                          {detail.accounts.map((acc) => (
                            <div
                              key={acc.id}
                              className="flex items-center justify-between gap-3 py-2 text-[13px]"
                            >
                              <span className="min-w-0 truncate">
                                {acc.name || acc.id}
                              </span>
                              <span
                                className={`shrink-0 text-[11px] ${
                                  acc.enabled ? 'text-success' : 'text-muted'
                                }`}
                              >
                                {acc.enabled ? '启用' : '停用'}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="border-b border-hairline pb-4">
                      <div className="mb-3 flex items-center gap-2">
                        <ShieldCheck size={14} className="text-muted" />
                        <h4 className="text-[13px] font-semibold">快捷查看</h4>
                      </div>
                      <div className="grid gap-2">
                        <a
                          href={toAdminDocumentHref(
                            `/messages?user_id=${encodeURIComponent(user.id)}`,
                          )}
                          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-md border border-hairline text-[12px] text-muted transition-colors hover:border-hairline hover:text-ink"
                        >
                          <MessageSquare size={12} />
                          查看消息
                        </a>
                        {canManageUsers && (
                          <>
                            <a
                              className="desk-button"
                              href={toAdminDocumentHref(
                                '/billing?user_id=' +
                                  encodeURIComponent(user.id),
                              )}
                            >
                              查看账单
                            </a>
                            <a
                              className="desk-button"
                              href={toAdminDocumentHref(
                                '/logs?user_id=' + encodeURIComponent(user.id),
                              )}
                            >
                              查看日志
                            </a>
                          </>
                        )}
                      </div>
                    </section>

                    {canManageUsers && (
                      <section>
                        <div className="mb-3 flex items-center gap-2">
                          <AlertTriangle size={14} className="text-error" />
                          <h4 className="text-[13px] font-semibold text-error">
                            危险操作
                          </h4>
                        </div>
                        <div className="space-y-2">
                          <button
                            type="button"
                            onClick={handleClearLogs}
                            disabled={clearingLogs}
                            className={`inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                              confirmClearLogs
                                ? 'bg-error text-white'
                                : 'border border-error text-error hover:bg-error hover:text-white'
                            }`}
                          >
                            {clearingLogs ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Trash2 size={12} />
                            )}
                            {confirmClearLogs
                              ? '确认清空该用户日志'
                              : '清空用户日志'}
                          </button>
                          {confirmClearLogs && !clearingLogs && (
                            <button
                              type="button"
                              onClick={() => setConfirmClearLogs(false)}
                              className="cursor-pointer text-[12px] text-muted hover:text-ink"
                            >
                              取消清空
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={handleDelete}
                            disabled={deleting}
                            className={`inline-flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                              confirmDelete
                                ? 'bg-error text-white'
                                : 'border border-error text-error hover:bg-error hover:text-white'
                            }`}
                          >
                            {deleting ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Trash2 size={12} />
                            )}
                            {confirmDelete
                              ? '确认注销，保留脱离账号的账务记录'
                              : '注销账号'}
                          </button>
                          {confirmDelete && !deleting && (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(false)}
                              className="cursor-pointer text-[12px] text-muted hover:text-ink"
                            >
                              取消删除
                            </button>
                          )}
                        </div>
                      </section>
                    )}
                  </aside>
                )}
              </div>
            </div>
          ) : (
            <div className="py-6 text-center text-[13px] text-muted">
              用户详情加载失败
            </div>
          )}
        </SidePanel>
      )}
    </div>
  );
}
