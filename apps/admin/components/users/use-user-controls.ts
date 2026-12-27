'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  admin,
  adminLogs,
  formatAdminErrorMessage,
  type AdminBalanceGrant,
  type AdminUser,
  type UserDetail,
  type WalletTransaction,
} from '@/lib/admin-api';
import { useToast } from '@/lib/use-toast';

export function useUserControls({
  user,
  canManageUsers,
  onRefresh,
}: {
  user: AdminUser;
  canManageUsers: boolean;
  onRefresh: () => void | Promise<void>;
}) {
  const [section, setSection] = useState<'balance' | 'activity' | 'settings'>(
    'balance',
  );
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [adjustingBalance, setAdjustingBalance] = useState(false);
  const [grantingBonus, setGrantingBonus] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmClearLogs, setConfirmClearLogs] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [msg, setMsg] = useState('');
  const [balanceDelta, setBalanceDelta] = useState('');
  const [balanceNote, setBalanceNote] = useState('');
  const [bonusAmount, setBonusAmount] = useState('');
  const [bonusNote, setBonusNote] = useState('');
  const [bonusExpiresAt, setBonusExpiresAt] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [balanceGrants, setBalanceGrants] = useState<AdminBalanceGrant[]>([]);
  const [balanceGrantsLoading, setBalanceGrantsLoading] = useState(false);
  const [includeExhaustedGrants, setIncludeExhaustedGrants] = useState(false);
  const { toast } = useToast();

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setMsg('');
    try {
      const [d, tx] = await Promise.all([
        admin.userDetail(user.id),
        admin.userTransactions(user.id),
      ]);
      setDetail(d);
      setTransactions(tx);
    } catch (err) {
      setMsg(formatAdminErrorMessage(err, '加载用户详情失败'));
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  const loadBalanceGrants = useCallback(async () => {
    setBalanceGrantsLoading(true);
    try {
      const grants = await admin.userBalanceGrants(user.id, {
        include_exhausted: includeExhaustedGrants,
        limit: 20,
      });
      setBalanceGrants(grants);
    } catch (err) {
      setMsg(formatAdminErrorMessage(err, '加载赠送余额批次失败'));
      setBalanceGrants([]);
    } finally {
      setBalanceGrantsLoading(false);
    }
  }, [includeExhaustedGrants, user.id]);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) {
      setSection('balance');
      void loadDetail();
    }
  };

  const collapse = () => {
    setExpanded(false);
    setConfirmClearLogs(false);
    setConfirmDelete(false);
    setResetPassword('');
    setShowResetPassword(false);
    setBalanceDelta('');
    setBalanceNote('');
  };

  useEffect(() => {
    if (!expanded || !detail) return;
    void loadBalanceGrants();
  }, [detail, expanded, loadBalanceGrants]);

  const handleDelete = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    try {
      await admin.deleteUser(user.id);
      toast('success', '账号已注销，账务记录已保留');
      void onRefresh();
    } catch (err) {
      const text = formatAdminErrorMessage(err, '删除失败');
      setMsg(text);
      toast('error', text);
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const handleAdjustBalance = async () => {
    const normalizedDelta = balanceDelta.trim();
    if (!/^-?\d+(\.\d{1,2})?$/.test(normalizedDelta)) {
      setMsg('请输入有效的调整金额（最多 2 位小数）');
      return;
    }
    const amount = Math.round(Number(normalizedDelta) * 100) / 100;
    if (!amount) {
      setMsg('调整金额不能为 0');
      return;
    }
    setAdjustingBalance(true);
    setMsg('');
    try {
      await admin.adjustPurchasedBalance(user.id, {
        amount_coins: amount,
        note: balanceNote || undefined,
      });
      setBalanceDelta('');
      setBalanceNote('');
      setMsg('余额已更新');
      toast('success', '余额已更新');
      void onRefresh();
      void loadDetail();
    } catch (err) {
      const text = formatAdminErrorMessage(err, '余额调整失败');
      setMsg(text);
      toast('error', text);
    } finally {
      setAdjustingBalance(false);
    }
  };

  const handleGrantBonus = async () => {
    const normalizedAmount = bonusAmount.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(normalizedAmount)) {
      setMsg('请输入有效的赠送金额（最多 2 位小数）');
      return;
    }
    const amount = Math.round(Number(normalizedAmount) * 100) / 100;
    if (amount <= 0) {
      setMsg('赠送金额必须大于 0');
      return;
    }

    setGrantingBonus(true);
    setMsg('');
    try {
      await admin.grantBonusBalance(user.id, {
        amount_coins: amount,
        note: bonusNote || undefined,
        expires_at: bonusExpiresAt
          ? new Date(`${bonusExpiresAt}T23:59:59.999+08:00`).toISOString()
          : undefined,
      });
      setBonusAmount('');
      setBonusNote('');
      setBonusExpiresAt('');
      setMsg('赠送余额已发放');
      toast('success', '赠送余额已发放');
      void onRefresh();
      void loadDetail();
      void loadBalanceGrants();
    } catch (err) {
      const text = formatAdminErrorMessage(err, '赠送余额失败');
      setMsg(text);
      toast('error', text);
    } finally {
      setGrantingBonus(false);
    }
  };

  const handleResetPassword = async () => {
    if (resetPassword.length < 8) {
      setMsg('新密码至少 8 位');
      return;
    }
    if (resetPassword !== resetPasswordConfirm) {
      setMsg('两次输入的新密码不一致');
      return;
    }

    setResettingPassword(true);
    setMsg('');
    try {
      await admin.resetUserPassword(user.id, resetPassword);
      setResetPassword('');
      setResetPasswordConfirm('');
      setMsg('密码已重置，旧登录态已失效');
      toast('success', '密码已重置，旧登录态已失效');
    } catch (err) {
      const text = formatAdminErrorMessage(err, '重置密码失败');
      setMsg(text);
      toast('error', text);
    } finally {
      setResettingPassword(false);
    }
  };

  const handleClearLogs = async () => {
    if (!confirmClearLogs) {
      setConfirmClearLogs(true);
      return;
    }
    setClearingLogs(true);
    setMsg('');
    try {
      const result = await adminLogs.clearUser(user.id);
      setMsg(`已清空 ${result.deleted_count} 条对话日志`);
      toast('success', `已清空 ${result.deleted_count} 条对话日志`);
      setConfirmClearLogs(false);
    } catch (err) {
      const text = formatAdminErrorMessage(err, '清空日志失败');
      setMsg(text);
      toast('error', text);
    } finally {
      setClearingLogs(false);
    }
  };

  const meaningfulTransactions = transactions
    .filter((tx) => tx.amount_coins !== 0)
    .slice(0, 8);

  return {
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
  };
}
