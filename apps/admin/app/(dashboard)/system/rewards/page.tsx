'use client';

import { useEffect, useState } from 'react';
import { admin, type AdminRechargePaymentConfig } from '@/lib/admin-api';
import { AdminAlert, AdminLoadingState } from '@/components/ui/admin-states';
import { useToast } from '@/lib/use-toast';
import { RechargeConfigPanel } from '../recharge-config-panel';

export default function AdminRewardConfigPage() {
  const [config, setConfig] = useState<AdminRechargePaymentConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const { toast } = useToast();
  useEffect(() => {
    let active = true;
    setError('');
    admin
      .rechargeConfig()
      .then((v) => {
        if (active) setConfig(v);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [reload]);
  if (!config)
    return error ? (
      <AdminAlert tone="error">
        {error} <button onClick={() => setReload((x) => x + 1)}>重试</button>
      </AdminAlert>
    ) : (
      <AdminLoadingState label="加载充值配置" />
    );
  return (
    <RechargeConfigPanel
      config={config}
      busy={busy}
      error={error}
      onSave={async (draft) => {
        setBusy(true);
        setError('');
        try {
          const saved = await admin.updateRechargeConfig(draft);
          setConfig(saved);
          toast('success', '充值配置已更新');
        } catch (err) {
          setError(err instanceof Error ? err.message : '保存失败');
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}
