import { adminRequest } from './admin-http';
import type {
  AdminRechargeOrderStatus,
  AdminRechargePayType,
  AdminRechargeOrdersResponse,
  AdminBillingChargeState,
  AdminTurnChargesResponse,
  AdminWalletTransactionsResponse,
  AdminRechargePaymentConfig,
  AdminRechargePaymentConfigUpdate,
} from './admin-api';

export const adminBillingApi = {
  rechargeOrders: (opts?: {
    user_id?: string;
    status?: AdminRechargeOrderStatus;
    pay_type?: AdminRechargePayType;
    limit?: number;
    offset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.user_id) params.set('user_id', opts.user_id);
    if (opts?.status) params.set('status', opts.status);
    if (opts?.pay_type) params.set('pay_type', opts.pay_type);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.offset) params.set('offset', String(opts.offset));
    const query = params.toString();
    return adminRequest<AdminRechargeOrdersResponse>(
      `/api/admin/billing/recharge-orders${query ? `?${query}` : ''}`,
    );
  },
  walletTransactions: (opts?: {
    user_id?: string;
    kind?: string;
    limit?: number;
    offset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.user_id) params.set('user_id', opts.user_id);
    if (opts?.kind) params.set('kind', opts.kind);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.offset) params.set('offset', String(opts.offset));
    const query = params.toString();
    return adminRequest<AdminWalletTransactionsResponse>(
      `/api/admin/billing/wallet-transactions${query ? `?${query}` : ''}`,
    );
  },
  billingCharges: (opts?: {
    user_id?: string;
    charge_state?: AdminBillingChargeState;
    limit?: number;
    offset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.user_id) params.set('user_id', opts.user_id);
    if (opts?.charge_state) params.set('charge_state', opts.charge_state);
    if (opts?.limit) params.set('limit', String(opts.limit));
    if (opts?.offset) params.set('offset', String(opts.offset));
    const query = params.toString();
    return adminRequest<AdminTurnChargesResponse>(
      `/api/admin/billing/charges${query ? `?${query}` : ''}`,
    );
  },
  rechargeConfig: () =>
    adminRequest<AdminRechargePaymentConfig>('/api/admin/recharge-config', {
      cache: 'no-store',
    }),
  updateRechargeConfig: (data: AdminRechargePaymentConfigUpdate) =>
    adminRequest<AdminRechargePaymentConfig>('/api/admin/recharge-config', {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
};
