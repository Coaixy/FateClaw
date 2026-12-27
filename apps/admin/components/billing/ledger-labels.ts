'use client';

import {
  type AdminBillingChargeState,
  type AdminBillingHoldState,
  type AdminRechargeOrderStatus,
  type AdminRechargePayType,
} from '@/lib/admin-api';

export const PAGE_SIZE = 20;

export const WALLET_KIND_OPTIONS = [
  { value: 'all', label: '全部流水' },
  { value: 'recharge_topup', label: '充值到账' },
  { value: 'manual_topup', label: '人工充值' },
  { value: 'manual_adjustment', label: '人工调整' },
  { value: 'bonus_grant', label: '赠送发放' },
  { value: 'gift_redeem', label: '礼品兑换' },
  { value: 'bonus_expire', label: '赠送过期' },
  { value: 'membership_subscription', label: '会员月费' },
  { value: 'overage_charge', label: '模型扣费' },
  { value: 'membership_allowance_use', label: '会员额度' },
] as const;

export function formatDateTime(iso: string | null) {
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

export function shortId(value: string | null | undefined) {
  if (!value) return '—';
  if (value.length <= 14) return value;
  return `${value.slice(0, 8)}...${value.slice(-4)}`;
}

export function userLabel(
  phone: string | null | undefined,
  userId: string | null,
) {
  return phone || (userId ? shortId(userId) : '已删除用户');
}

export function rechargeStatusLabel(status: AdminRechargeOrderStatus) {
  if (status === 'paid') return '已支付';
  if (status === 'failed') return '失败';
  return '待支付';
}

export function payTypeLabel(payType: AdminRechargePayType) {
  return payType === 'wechat' ? '微信' : '支付宝';
}

export function holdStateLabel(state: AdminBillingHoldState) {
  if (state === 'held') return '冻结中';
  if (state === 'released') return '已释放';
  return '未冻结';
}

export function chargeStateLabel(state: AdminBillingChargeState) {
  return state === 'charged' ? '已扣费' : '待结算';
}

export function walletKindLabel(kind: string) {
  return (
    WALLET_KIND_OPTIONS.find((option) => option.value === kind)?.label ?? kind
  );
}
