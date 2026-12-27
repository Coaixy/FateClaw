import { adminRequest } from './admin-http';
import type {
  AdminSession,
  AdminStatusStats,
  AdminRechargeStatsRange,
  GlobalStats,
  AdminSystemConfigOverview,
  AdminModelSettingsUpdate,
  AdminRuntimeStatus,
} from './admin-api';
export const adminSystemApi = {
  verify: () =>
    adminRequest<AdminSession>('/api/admin/verify', {
      method: 'POST',
    }),
  runtimeStatus: () =>
    adminRequest<AdminRuntimeStatus>('/api/admin/runtime-status'),
  stats: (options?: {
    rechargeRange?: AdminRechargeStatsRange;
    rechargeStartDate?: string;
    rechargeEndDate?: string;
  }) => {
    const params = new URLSearchParams();
    if (options?.rechargeRange) {
      params.set('recharge_range', options.rechargeRange);
    }
    if (options?.rechargeStartDate) {
      params.set('recharge_start_date', options.rechargeStartDate);
    }
    if (options?.rechargeEndDate) {
      params.set('recharge_end_date', options.rechargeEndDate);
    }
    const query = params.toString();
    return adminRequest<GlobalStats>(
      `/api/admin/stats${query ? `?${query}` : ''}`,
    );
  },
  status: () => adminRequest<AdminStatusStats>('/api/admin/status'),
  systemConfig: () =>
    adminRequest<AdminSystemConfigOverview>('/api/admin/system-config'),
  modelKey: (id: string, signal?: AbortSignal) =>
    adminRequest<{ revision: number; api_key: string }>(
      '/api/admin/system-config/model/' + encodeURIComponent(id) + '/key',
      { signal, cache: 'no-store' },
    ),
  preflightModelSettings: (data: AdminModelSettingsUpdate) =>
    adminRequest<import('@fateclaw/contracts/model-settings').ModelPreflight>(
      '/api/admin/system-config/model/preflight',
      {
        method: 'POST',
        body: JSON.stringify({
          ...data,
          nodes: data.nodes.map(({ api_key: _, ...node }) => node),
        }),
      },
    ),
  updateModelSettings: (data: AdminModelSettingsUpdate) =>
    adminRequest<AdminSystemConfigOverview>('/api/admin/system-config/model', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};
