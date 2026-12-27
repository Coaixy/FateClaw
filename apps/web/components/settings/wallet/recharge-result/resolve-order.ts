import { billingApi, type RechargeOrder } from '@/features/billing/api';

/** Never infer the current checkout from list order. Some older providers
 * send one ambiguous trade_id for either kind of identifier. */
export async function resolveReturnedOrder(
  merchant: string,
  provider: string,
  api: Pick<
    typeof billingApi,
    'syncRechargeOrder' | 'rechargeOrders'
  > = billingApi,
) {
  if (!merchant && !provider) return null;
  const matches = (order: RechargeOrder) => {
    if (merchant && merchant === provider)
      return (
        order.trade_id === merchant || order.provider_trade_id === merchant
      );
    return (
      (!merchant || order.trade_id === merchant) &&
      (!provider || order.provider_trade_id === provider)
    );
  };
  if (merchant) {
    try {
      const order = await api.syncRechargeOrder(merchant);
      return matches(order) ? order : null;
    } catch (error) {
      const known = (await api.rechargeOrders()).filter(matches);
      if (known.length !== 1) throw error;
      if (known[0].trade_id === merchant) return known[0];
      return syncLocal(known[0]);
    }
  }
  const orders = (await api.rechargeOrders()).filter(matches);
  return orders.length === 1 ? syncLocal(orders[0]) : null;
  async function syncLocal(known: RechargeOrder) {
    try {
      const order = await api.syncRechargeOrder(known.trade_id);
      return order.trade_id === known.trade_id && matches(order) ? order : null;
    } catch {
      return known;
    }
  }
}
