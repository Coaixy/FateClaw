'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { modelSettingsApi } from '@/features/model-settings/api';
import { billingApi } from '@/features/billing/api';
import { useAuth } from '@/features/auth/hooks/use-auth';
import {
  getAuthTokenSnapshot,
  isAuthTokenSnapshotCurrent,
} from '@/lib/auth-scoped-cache';

interface Part<T> {
  owner: string;
  token: string | null;
  value?: T;
  refreshing: boolean;
  failed: boolean;
}

function useWalletPart<T>(
  owner: string,
  token: string | null,
  fetchPart: () => Promise<T>,
) {
  const [state, setState] = useState<Part<T>>();
  const latest = useRef<symbol | null>(null);
  const refresh = useCallback(async () => {
    if (!owner || !isAuthTokenSnapshotCurrent(token)) return;
    const id = Symbol();
    latest.current = id;
    setState((old) => ({
      owner,
      token,
      value:
        old?.owner === owner && old.token === token ? old.value : undefined,
      refreshing: true,
      failed: false,
    }));
    const result = await fetchPart().then(
      (value) => ({ ok: true as const, value }),
      () => ({ ok: false as const }),
    );
    if (latest.current !== id || !isAuthTokenSnapshotCurrent(token)) return;
    setState((old) => ({
      owner,
      token,
      value: result.ok ? result.value : old?.value,
      refreshing: false,
      failed: !result.ok,
    }));
  }, [owner, token, fetchPart]);
  useEffect(() => {
    void refresh();
    return () => {
      latest.current = null;
    };
  }, [refresh]);
  const own =
    owner && state?.owner === owner && state.token === token
      ? state
      : undefined;
  return {
    value: own?.value,
    refreshing: own?.refreshing ?? Boolean(owner),
    failed: own?.failed ?? false,
    refresh,
  };
}

export function useWalletOverview() {
  const owner = useAuth().user?.id ?? '';
  const token = getAuthTokenSnapshot();
  const status = useWalletPart(owner, token, billingApi.status);
  const ledger = useWalletPart(owner, token, billingApi.transactions);
  const orders = useWalletPart(owner, token, billingApi.rechargeOrders);
  const stats = useWalletPart(owner, token, billingApi.rechargeStats);
  const pricing = useWalletPart(owner, token, modelSettingsApi.overview);
  const parts = { status, ledger, orders, stats, pricing };
  return {
    owner,
    parts,
    billingInfo: status.value ?? null,
    transactions: ledger.value ?? [],
    rechargeOrders: orders.value ?? [],
    rechargeStats: stats.value ?? null,
    refreshing: Object.values(parts).some((part) => part.refreshing),
    async refresh() {
      await Promise.all(Object.values(parts).map((part) => part.refresh()));
    },
  };
}
